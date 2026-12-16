import { toast } from 'sonner';
import { useAppStore, type Doc, type Mode, type ParseState } from './store/app';
import { getSettings } from './store/settings';
import {
  getModel,
  getParsedText,
  markSynced,
  setParsed,
  dropDoc,
  formatOptionsFor,
  getDocumentFormatStyle,
  setDocumentFormatStyle,
  cancelPendingModelSync,
  forgetDocumentState,
  type DocumentFormatStyle,
} from './model/registry';
import {
  getDocHistory,
  dropDocHistory,
  setHistoryDocumentTextProvider,
  applyTextChanges,
  type PersistedHistory,
  type TextChange,
} from './model/docHistory';
import { parseJson } from './lib/json/parse';
import { DUPLICATE_SCAN_LIMIT } from './lib/json/duplicates';
import { findDuplicateKeysInWorker } from './lib/json/duplicatesClient';
import { stringifyAsync } from './lib/json/format';
import { repairJson } from './lib/json/repair';
import { getSample } from './lib/json/samples';
import { convertText, jsonName } from './lib/json/convertTools';
import { copyText, downloadText, nextFrame, readFileText, byteLength } from './lib/utils';
import { encodeShare, buildShareUrl } from './lib/json/share';
import { textTools } from './lib/json/tools';
import { forgetEditorState, flushEditor, getEditor, type EditorApi } from './model/editorRegistry';
import { LIMITS, LIMIT_LABELS } from './lib/limits';

export type { EditorApi };

// Lets the history snapshot mirror seed its base text from the live store on first use.
setHistoryDocumentTextProvider((docId) => useAppStore.getState().docs.find((entry) => entry.id === docId)?.text ?? null);

/* ------------------------------- parsing ------------------------------- */

const inflightParses = new Map<string, { text: string; promise: Promise<ParseState> }>();

export function parseDocument(docId: string, options: { silent?: boolean } = {}): Promise<ParseState> {
  const doc = useAppStore.getState().docs.find((entry) => entry.id === docId);
  if (!doc) return Promise.resolve({ status: 'idle' });
  const existing = inflightParses.get(docId);
  // Coalesce duplicate parse requests for the same text (boot, view switch, debounce).
  if (existing && existing.text === doc.text) return existing.promise;
  const promise = runParse(docId, doc.text, options).finally(() => {
    if (inflightParses.get(docId)?.promise === promise) inflightParses.delete(docId);
  });
  inflightParses.set(docId, { text: doc.text, promise });
  return promise;
}

async function runParse(docId: string, text: string, options: { silent?: boolean }): Promise<ParseState> {
  // An empty editor is not a syntax error – leave it in the neutral "idle" state.
  if (!text.trim()) {
    useAppStore.getState().setParse(docId, { status: 'idle' });
    dropDoc(docId);
    return { status: 'idle' };
  }
  const large = text.length > 2_000_000 && !options.silent;
  if (large) useAppStore.getState().setBusy({ message: 'Parsing document…' });
  await nextFrame();
  if (large) await nextFrame();
  const stillCurrent = () => useAppStore.getState().docs.find((entry) => entry.id === docId)?.text === text;
  if (!stillCurrent()) {
    if (large) useAppStore.getState().setBusy(null);
    return useAppStore.getState().docs.find((entry) => entry.id === docId)?.parse ?? { status: 'idle' };
  }
  const result = parseJson(text);
  const parse: ParseState = result.ok
    ? { status: 'valid', duplicates: result.duplicates }
    : { status: 'error', error: result.error };
  if (result.ok) setParsed(docId, text, result.value);
  else dropDoc(docId);
  useAppStore.getState().setParse(docId, parse);
  // Documents above the synchronous scan limit get duplicate-key warnings from a
  // background worker once the parse finishes (the text must not change meanwhile).
  if (result.ok && text.length > DUPLICATE_SCAN_LIMIT) void detectDuplicatesLater(docId, text);
  if (large) useAppStore.getState().setBusy(null);
  return parse;
}

async function detectDuplicatesLater(docId: string, text: string): Promise<void> {
  try {
    const duplicates = await findDuplicateKeysInWorker(text);
    if (!duplicates.length) return;
    const state = useAppStore.getState();
    const doc = state.docs.find((entry) => entry.id === docId);
    if (!doc || doc.text !== text || doc.parse.status !== 'valid') return;
    state.setParse(docId, { ...doc.parse, duplicates });
  } catch {
    // Duplicate warnings for large documents are an enhancement; parsing still succeeds without them.
  }
}

export function goToError(docId: string): void {
  const doc = useAppStore.getState().docs.find((entry) => entry.id === docId);
  if (doc?.parse.status === 'error' && doc.parse.error) {
    useAppStore.getState().setMode('code');
    useAppStore.getState().requestGoTo(docId, doc.parse.error.line, doc.parse.error.column);
  }
}

/** Serialize the visual tree back into the document text. */
export async function syncTextFromTree(docId: string): Promise<boolean> {
  const model = getModel(docId);
  const store = useAppStore.getState();
  const doc = store.docs.find((entry) => entry.id === docId);
  if (!model || !doc) return false;
  // A pending background sync is superseded by this explicit serialization.
  cancelPendingModelSync(docId);
  const large = doc.text.length > 2_000_000;
  if (large) store.setBusy({ message: 'Serializing document…' });
  await nextFrame();
  const settings = getSettings();
  const text = await stringifyAsync(model.value, formatOptionsFor(docId), settings.naturalSort);
  markSynced(docId, text);
  const latest = useAppStore.getState();
  latest.setText(docId, text);
  latest.setTreeDirty(docId, false);
  if (large) latest.setBusy(null);
  return true;
}

/** Make sure a document is parsed and valid before entering a visual view. */
export async function prepareMode(docId: string, target: Mode): Promise<boolean> {
  const store = useAppStore.getState();
  const doc = store.docs.find((entry) => entry.id === docId);
  if (!doc) return true;
  if (target === 'code') {
    if (doc.treeDirty) await syncTextFromTree(docId);
    return true;
  }
  // An empty document can be shown in any view; the view renders an empty state.
  if (!doc.text.trim()) return true;
  let parse = doc.parse;
  // If the text changed since the last parse (e.g. the user typed in the code
  // view and switched views before the debounce fired), parse it now.
  if (parse.status !== 'valid' || getParsedText(docId) !== doc.text) {
    parse = await parseDocument(docId);
  }
  if (parse.status !== 'valid') {
    toast.error('The document is not valid JSON', { description: 'Fix the errors in the code view or use Repair.' });
    useAppStore.getState().setMode('code');
    goToError(docId);
    return false;
  }
  return true;
}

export async function switchMode(target: Mode, pane: 'main' | 'second' = 'main'): Promise<void> {
  const state = useAppStore.getState();
  const docId = state.activeId;
  if (!docId) {
    if (pane === 'main') state.setMode(target);
    else state.setSecondMode(target);
    return;
  }
  // Commit pending keystrokes before deciding which document the view will show.
  flushEditor(docId);
  if (!(await prepareMode(docId, target))) return;
  const latest = useAppStore.getState();
  if (pane === 'main') latest.setMode(target);
  else latest.setSecondMode(target);
  // The filter is a tree-only, read-only view. Leaving the tree clears it so the
  // form and table views never appear editable while edits are silently blocked.
  if (target !== 'tree') {
    const showsTree = pane === 'main' ? latest.secondMode === 'tree' && latest.split : latest.mode === 'tree';
    if (!showsTree) {
      const model = getModel(docId);
      model?.setFilter(null);
      model?.setMatches(new Set());
    }
  }
}

/* ------------------------------- documents ------------------------------- */

export function newDocument(text = ''): string {
  return useAppStore.getState().createDoc({ text, name: 'untitled.json', source: { kind: 'blank' } });
}

export async function openFile(file: File, formatHint?: string): Promise<boolean> {
  if (file.size > LIMITS.maxImportBytes) {
    throw new Error(`This file is larger than the ${LIMIT_LABELS.maxImport} streaming limit.`);
  }
  if (file.size > LIMITS.editableBytes) {
    // Huge files are streamed and validated instead of being loaded into memory.
    useAppStore.getState().setAnalysisTarget({ kind: 'file', file });
    useAppStore.getState().setDialog('analyze');
    return false;
  }
  if (file.size > LIMITS.warnBytes) {
    toast.message('Opening a large document', {
      description: `${Math.round(file.size / 1024 / 1024)} MB · code view is disabled above ${LIMIT_LABELS.codeEditor}`,
    });
  }
  const text = await readFileText(file);
  const name = file.name || 'untitled.json';
  const converted = await convertOnOpen(text, name, formatHint);
  const id = useAppStore.getState().createDoc({ text: converted, name: jsonName(name), source: { kind: 'file', label: name }, savedText: converted });
  void parseDocument(id);
  return true;
}

/** Open the streaming analyzer for a file chosen by the user. */
export function analyzeFile(file: File): void {
  if (file.size > LIMITS.maxImportBytes) {
    toast.error('File too large', { description: `The streaming analyzer accepts files up to ${LIMIT_LABELS.maxImport}.` });
    return;
  }
  useAppStore.getState().setAnalysisTarget({ kind: 'file', file });
  useAppStore.getState().setDialog('analyze');
}

/** Open the streaming analyzer for a remote URL (downloaded by the worker, never loaded into the editor). */
export function analyzeUrl(url: string): void {
  if (!/^https?:\/\//i.test(url)) {
    toast.error('Enter a valid http(s) URL');
    return;
  }
  useAppStore.getState().setAnalysisTarget({ kind: 'url', url });
  useAppStore.getState().setDialog('analyze');
}

class ResponseTooLargeError extends Error {}

/** Returns true when the URL was opened in the editor, false when it was handed to the analyzer. */
export async function openUrl(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  let response: Response | null = null;
  try {
    response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
    const length = Number(response.headers.get('content-length') ?? 0);
    if (length > LIMITS.maxImportBytes) throw new Error(`The response is larger than the ${LIMIT_LABELS.maxImport} streaming limit.`);
    if (length > LIMITS.editableBytes) {
      await response.body?.cancel().catch(() => undefined);
      analyzeUrl(url);
      toast.message('Opening in the large-file analyzer', { description: 'This response is larger than the 128 MB editing limit; it is streamed without loading it into the editor.' });
      return false;
    }
    const text = await readLimitedText(response, LIMITS.editableBytes);
    const name = decodeURIComponent(url.split(/[?#]/)[0].split('/').pop() || 'from-url.json');
    const converted = await convertOnOpen(text, name);
    const convertedName = jsonName(name);
    const docName = convertedName === name && !/\.[^./]+$/.test(name) ? `${name}.json` : convertedName;
    const id = useAppStore.getState().createDoc({ text: converted, name: docName, source: { kind: 'url', label: url }, savedText: converted });
    void parseDocument(id);
    return true;
  } catch (error) {
    if (error instanceof ResponseTooLargeError) {
      await response?.body?.cancel().catch(() => undefined);
      analyzeUrl(url);
      toast.message('Opening in the large-file analyzer', { description: 'This response is larger than the 128 MB editing limit; it is streamed without loading it into the editor.' });
      return false;
    }
    if ((error as Error).name === 'AbortError') throw new Error('The request timed out after 30 seconds. The server may be slow or blocking the request.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function readLimitedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return response.text();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ResponseTooLargeError('Response exceeds the editing limit');
      }
      text += decoder.decode(value, { stream: true });
    }
  }
  return text + decoder.decode();
}

async function convertOnOpen(text: string, name: string, formatHint?: string): Promise<string> {
  const converted = await convertText(text, name, formatHint);
  return converted ?? text;
}

export function openSample(id: string): Promise<void> {
  const sample = getSample(id);
  if (!sample) return Promise.resolve();
  const state = useAppStore.getState();
  const existing = state.docs.find((doc) => doc.source.kind === 'sample' && doc.source.label === sample.id);
  if (existing) {
    state.setActive(existing.id);
    return Promise.resolve();
  }
  if (sample.size !== 'large') {
    const text = sample.load();
    const docId = state.createDoc({ text, name: sample.name, source: { kind: 'sample', label: sample.id }, savedText: text });
    void parseDocument(docId, { silent: true });
    return Promise.resolve();
  }
  state.setBusy({ message: 'Generating sample…', detail: 'Creating 100,000 records in a background worker' });
  return (async () => {
    try {
      const { generateSampleInWorker } = await import('./lib/json/sampleClient');
      const text = await generateSampleInWorker();
      const latest = useAppStore.getState();
      const docId = latest.createDoc({ text, name: sample.name, source: { kind: 'sample', label: sample.id }, savedText: text });
      void parseDocument(docId, { silent: true });
    } catch (error) {
      toast.error('Could not generate the sample', { description: error instanceof Error ? error.message : String(error) });
    } finally {
      useAppStore.getState().setBusy(null);
    }
  })();
}

export function closeDocument(id: string): void {
  const state = useAppStore.getState();
  const doc = state.docs.find((entry) => entry.id === id);
  if (!doc) return;
  const dirty = doc.text !== doc.savedText || doc.treeDirty;
  const doClose = () => {
    dropDoc(id);
    dropDocHistory(id);
    forgetDocumentState(id);
    forgetEditorState(id);
    useAppStore.getState().closeDoc(id);
  };
  if (dirty && getSettings().confirmClose) {
    toast('Close without saving?', {
      description: `"${doc.name}" has changes that were not downloaded.`,
      action: { label: 'Close', onClick: doClose },
    });
  } else doClose();
}

export async function duplicateDocument(id: string): Promise<void> {
  const doc = useAppStore.getState().docs.find((entry) => entry.id === id);
  if (!doc) return;
  // Flush pending code typing and serialize unsaved tree edits so the copy is current.
  const text = await outputText(doc);
  if (text === null) return;
  const copyId = useAppStore.getState().createDoc({ text, name: doc.name, source: { kind: 'blank' } });
  void parseDocument(copyId);
}

/** Close every tab except `keepId`, confirming once if any of them has unsaved edits. */
export function closeOtherDocuments(keepId: string): void {
  const state = useAppStore.getState();
  const others = state.docs.filter((doc) => doc.id !== keepId);
  if (!others.length) return;
  const dirty = others.filter((doc) => doc.text !== doc.savedText || doc.treeDirty);
  const closeThem = () => {
    const latest = useAppStore.getState();
    for (const doc of latest.docs) {
      if (doc.id === keepId) continue;
      dropDoc(doc.id);
      dropDocHistory(doc.id);
      forgetDocumentState(doc.id);
      forgetEditorState(doc.id);
      latest.closeDoc(doc.id);
    }
  };
  if (dirty.length && getSettings().confirmClose) {
    toast(`Close ${others.length} other tab${others.length === 1 ? '' : 's'}?`, {
      description: `${dirty.length} of them ${dirty.length === 1 ? 'has' : 'have'} edits that were not downloaded.`,
      action: { label: 'Close others', onClick: closeThem },
    });
  } else closeThem();
}

/** Close all tabs, confirming once when there are unsaved edits. */
export function closeAllDocuments(): void {
  const state = useAppStore.getState();
  const docs = state.docs;
  if (!docs.length) return;
  const dirty = docs.filter((doc) => doc.text !== doc.savedText || doc.treeDirty);
  const closeThem = () => {
    for (const doc of useAppStore.getState().docs) {
      dropDoc(doc.id);
      dropDocHistory(doc.id);
      forgetDocumentState(doc.id);
      forgetEditorState(doc.id);
      useAppStore.getState().closeDoc(doc.id);
    }
  };
  if (dirty.length && getSettings().confirmClose) {
    toast(`Close all ${docs.length} tabs?`, {
      description: `${dirty.length} ${dirty.length === 1 ? 'has' : 'have'} edits that were not downloaded.`,
      action: { label: 'Close all', onClick: closeThem },
    });
  } else closeThem();
}

/** Current text for output – serializes the tree first when needed. */
export async function outputText(doc: Doc): Promise<string | null> {
  // Make sure debounced code edits are part of the document we are exporting.
  flushEditor(doc.id);
  const latest = useAppStore.getState().docs.find((entry) => entry.id === doc.id);
  if (!latest) return null;
  if (latest.treeDirty) {
    const ok = await syncTextFromTree(latest.id);
    if (!ok) return null;
    return useAppStore.getState().docs.find((entry) => entry.id === latest.id)?.text ?? null;
  }
  return latest.text;
}

export async function downloadDocument(docId?: string): Promise<void> {
  const state = useAppStore.getState();
  const doc = state.docs.find((entry) => entry.id === (docId ?? state.activeId));
  if (!doc) return;
  const text = await outputText(doc);
  if (text === null) return;
  downloadText(doc.name, text);
  useAppStore.getState().markSaved(doc.id);
  toast.success(`Downloaded ${doc.name}`, { description: `${byteLength(text)} bytes` });
}

export async function copyDocument(): Promise<void> {
  const doc = useAppStore.getState().docs.find((entry) => entry.id === useAppStore.getState().activeId);
  if (!doc) return;
  const text = await outputText(doc);
  if (text === null) return;
  if (await copyText(text)) toast.success('Copied to clipboard');
  else toast.error('Clipboard access was blocked by the browser');
}

export async function saveToDisk(docId?: string): Promise<void> {
  const state = useAppStore.getState();
  const doc = state.docs.find((entry) => entry.id === (docId ?? state.activeId));
  if (!doc) return;
  const text = await outputText(doc);
  if (text === null) return;
  if (!('showSaveFilePicker' in window)) {    downloadText(doc.name, text);
    useAppStore.getState().markSaved(doc.id);
    return;
  }
  try {
    const handle = await window.showSaveFilePicker!({ suggestedName: doc.name, types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }] });
    const writable = await handle.createWritable();
    await writable.write(text);
    await writable.close();
    useAppStore.getState().renameDoc(doc.id, handle.name);
    useAppStore.getState().markSaved(doc.id);
    toast.success(`Saved ${handle.name}`);
  } catch (error) {
    if ((error as Error).name !== 'AbortError') toast.error('Could not save the file');
  }
}

/* ------------------------------- editing ------------------------------- */

/**
 * Undo the most recent operation on the active document, regardless of which
 * view (code, tree, form, table) made it. Tree and code edits share one log.
 */
export function undo(): void {
  const docId = useAppStore.getState().activeId;
  if (!docId) return;
  // Commit pending keystrokes first so their history entry exists in the log.
  flushEditor(docId);
  const label = getDocHistory(docId).undo();
  if (label) toast.message(`Undone: ${label}`, { id: 'history-toast' });
}

export function redo(): void {
  const docId = useAppStore.getState().activeId;
  if (!docId) return;
  flushEditor(docId);
  const label = getDocHistory(docId).redo();
  if (label) toast.message(`Redone: ${label}`, { id: 'history-toast' });
}

/**
 * Apply recorded text splices. When the code editor is mounted (code view or a split
 * view with a code pane) the live editor receives them directly; otherwise (undo
 * issued from tree/form/table) the stored document text is patched.
 *
 * Visual views need a freshly parsed value immediately; a code-only view skips the
 * eager parse because the debounced parser (or on-demand parsing) will handle it,
 * so holding Ctrl+Z in the code editor does not re-parse a large document per step.
 */
export function applyTextHistory(docId: string, groups: TextChange[][]): void {
  const api = getEditor(docId);
  if (api) {
    api.applyChanges(groups);
  } else {
    const doc = useAppStore.getState().docs.find((entry) => entry.id === docId);
    if (!doc) return;
    let text = doc.text;
    for (const group of groups) text = applyTextChanges(text, group);
    if (text !== doc.text) useAppStore.getState().setText(docId, text);
  }
  const state = useAppStore.getState();
  if (state.split || state.mode !== 'code') void parseDocument(docId, { silent: true });
}

/** Replace the live document text with a restored history state (not recorded as a new edit). */
function applyHistorySnapshot(docId: string, text: string): void {
  const state = useAppStore.getState();
  const doc = state.docs.find((entry) => entry.id === docId);
  if (!doc) return;
  cancelPendingModelSync(docId);
  if (doc.text !== text) {
    // Snapshot entries are plain text states; drop any live tree model tied to the old text.
    dropDoc(docId);
    state.setText(docId, text);
    state.setTreeDirty(docId, false);
  }
  getEditor(docId)?.syncText(text);
  const latest = useAppStore.getState();
  if (latest.split || latest.mode !== 'code') void parseDocument(docId, { silent: true });
}

/**
 * Restore a persisted snapshot history after a reload. The stored history is accepted
 * only when its current state matches the document text that was restored.
 */
export function restorePersistedHistory(docId: string, payload: PersistedHistory): boolean {
  const doc = useAppStore.getState().docs.find((entry) => entry.id === docId);
  if (!doc) return false;
  if (!payload || !Array.isArray(payload.states) || typeof payload.cursor !== 'number') return false;
  if (payload.states[payload.cursor] !== doc.text) return false;
  return getDocHistory(docId).restoreSnapshots(payload, (text) => applyHistorySnapshot(docId, text));
}

export async function applyFormat(options: { minify?: boolean; sortKeys?: 'asc' | 'desc'; escapeUnicode?: boolean }): Promise<void> {
  const state = useAppStore.getState();
  const doc = state.docs.find((entry) => entry.id === state.activeId);
  if (!doc) return;
  const settings = getSettings();
  const text = await outputText(doc);
  if (text === null) return;
  if (!text.trim()) return;
  const parsed = parseJson(text);
  if (!parsed.ok) {
    toast.error('Cannot format: the document is not valid JSON', { description: parsed.error.message });
    goToError(doc.id);
    return;
  }
  const formatted = await stringifyAsync(parsed.value, {
    indent: options.minify ? 0 : settings.indent,
    sortKeys: options.sortKeys,
    escapeUnicode: options.escapeUnicode,
  }, settings.naturalSort);
  // Remember the explicit format choices so later tree serialization / undo keeps them.
  const previousStyle = getDocumentFormatStyle(doc.id);
  const nextStyle: DocumentFormatStyle = {
    indent: options.minify ? 0 : undefined,
    sortKeys: options.sortKeys,
    escapeUnicode: options.escapeUnicode ? true : undefined,
  };
  setDocumentFormatStyle(doc.id, nextStyle);
  if (formatted === text) {
    void parseDocument(doc.id, { silent: true });
    toast.message('The document is already formatted');
    return;
  }
  const label = options.minify ? 'Minify document' : options.sortKeys ? 'Sort keys' : options.escapeUnicode ? 'Escape Unicode' : 'Format document';
  if (doc.treeDirty) {
    // Formatting unsaved tree edits keeps the live model and records an undoable step
    // that switches the text + style between the pre-format serialization and the
    // formatted output; the model's own edit history stays valid underneath.
    markSynced(doc.id, formatted);
    const latest = useAppStore.getState();
    latest.setText(doc.id, formatted);
    latest.setTreeDirty(doc.id, false);
    flushEditor(doc.id);
    void parseDocument(doc.id, { silent: true });
    recordFormatStep(doc.id, label, text, formatted, previousStyle, nextStyle);
  } else replaceDocumentText(doc.id, formatted, label);
  toast.success(options.minify ? 'Document minified' : options.sortKeys ? 'Keys sorted' : 'Document formatted');
  if (parsed.duplicates?.length) {
    toast.warning(`${parsed.duplicates.length} duplicate key${parsed.duplicates.length === 1 ? '' : 's'} collapsed`, {
      description: 'JSON objects cannot keep duplicate keys; the last value was kept.',
    });
  }
}

/** Record a format action applied on top of unsaved tree edits (toggles text + style). */
function recordFormatStep(
  docId: string,
  label: string,
  beforeText: string,
  afterText: string,
  beforeStyle: DocumentFormatStyle | undefined,
  afterStyle: DocumentFormatStyle,
): void {
  const apply = (targetText: string, style: DocumentFormatStyle) => {
    setDocumentFormatStyle(docId, style);
    markSynced(docId, targetText);
    const state = useAppStore.getState();
    state.setText(docId, targetText);
    state.setTreeDirty(docId, false);
    state.setParse(docId, { status: 'valid' });
    void parseDocument(docId, { silent: true });
  };
  getDocHistory(docId).record({
    label,
    origin: 'command',
    snapshot: afterText,
    undo: () => apply(beforeText, beforeStyle ?? {}),
    redo: () => apply(afterText, afterStyle),
  });
}

/**
 * Replace the whole document text as one undoable step.
 *
 * In the code view the mounted editor records the replacement as a labelled code
 * edit. From visual views (or when the code editor is unmounted) the new text is
 * applied and re-parsed, and a text-replacement entry is added to the shared log so
 * Repair / text tools / Format can be undone from any view.
 */
export function replaceDocumentText(docId: string, text: string, label = 'Replace document'): void {
  const state = useAppStore.getState();
  const doc = state.docs.find((entry) => entry.id === docId);
  if (!doc) return;
  const before = doc.text;
  if (before === text) return;
  const api = getEditor(docId);
  if (api && state.mode === 'code') {
    api.replaceText(text, label);
    flushEditor(docId);
    void parseDocument(docId, { silent: true });
    return;
  }
  dropDoc(docId);
  useAppStore.getState().setText(docId, text);
  void parseDocument(docId, { silent: true });
  getDocHistory(docId).recordTextChange(
    label,
    [{ from: 0, to: before.length, insert: text }],
    [{ from: 0, to: text.length, insert: before }],
    false,
    (groups) => applyTextHistory(docId, groups),
    before,
  );
}

export async function repairDocument(): Promise<void> {
  const state = useAppStore.getState();
  const doc = state.docs.find((entry) => entry.id === state.activeId);
  if (!doc) return;
  // Flushes pending typing and serializes unsaved tree edits first.
  const currentText = await outputText(doc);
  if (currentText === null) return;
  const result = await repairJson(currentText);
  if (!result.ok) {
    toast.error('Could not repair the document', { description: result.error });
    return;
  }
  if (result.text === currentText) {
    toast.message('The document is already valid JSON');
    return;
  }
  replaceDocumentText(doc.id, result.text, 'Repair document');
  toast.success('Document repaired');
}

export async function applyTextTool(id: string): Promise<void> {
  const state = useAppStore.getState();
  const doc = state.docs.find((entry) => entry.id === state.activeId);
  if (!doc) return;
  const tool = textTools.find((entry) => entry.id === id);
  if (!tool) return;
  try {
    const currentText = await outputText(doc);
    if (currentText === null) return;
    const text = tool.run(currentText, getSettings().indent);
    replaceDocumentText(doc.id, text, tool.label);
    toast.success(tool.label);
  } catch (error) {
    toast.error('Tool failed', { description: error instanceof Error ? error.message : String(error) });
  }
}

export async function shareDocument(): Promise<void> {
  const state = useAppStore.getState();
  const doc = state.docs.find((entry) => entry.id === state.activeId);
  if (!doc) return;
  const text = await outputText(doc);
  if (text === null) return;
  const payload = await encodeShare(text);
  const url = buildShareUrl(payload);
  if (url.length > LIMITS.shareSoftChars) {
    toast.error('The document is too large to share via a link', { description: 'Use Download instead.' });
    return;
  }
  if (await copyText(url)) toast.success('Share link copied', { description: 'The document is embedded in the link – nothing is uploaded.' });
  else toast.error('Clipboard access was blocked by the browser');
}
