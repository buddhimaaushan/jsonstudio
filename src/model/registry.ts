import { TreeModel } from './TreeModel';
import type { HistoryController } from './Invoker';
import { getSettings } from '../store/settings';
import { useAppStore } from '../store/app';
import { getEditor } from './editorRegistry';
import { getDocHistory, type DocumentHistory } from './docHistory';
import { stringifyAsync, stringifySync, type FormatOptions, type Indent } from '../lib/json/format';
import { LIMITS } from '../lib/limits';
import type { JsonValue } from '../lib/json/types';

interface Entry {
  text: string;
  value: JsonValue;
  model: TreeModel | null;
}

/**
 * Parsed values and tree models per document. A model is created lazily when a
 * visual view first needs it and is reused as long as the document text is the
 * text the model was built from (or synced to).
 */
const entries = new Map<string, Entry>();

/** Formatting chosen by the last explicit Format action of a document (survives tree undo/sync). */
export interface DocumentFormatStyle {
  indent?: Indent;
  sortKeys?: 'asc' | 'desc';
  escapeUnicode?: boolean;
}

const formatStyles = new Map<string, DocumentFormatStyle>();

export function setDocumentFormatStyle(docId: string, style: DocumentFormatStyle): void {
  formatStyles.set(docId, { indent: style.indent, sortKeys: style.sortKeys, escapeUnicode: style.escapeUnicode });
}

/** Current explicit format style of a document, or undefined when settings are used as-is. */
export function getDocumentFormatStyle(docId: string): DocumentFormatStyle | undefined {
  const style = formatStyles.get(docId);
  return style ? { ...style } : undefined;
}

/** Serialization options for a document: its explicit format style, falling back to settings. */
export function formatOptionsFor(docId: string): FormatOptions {
  const style = formatStyles.get(docId);
  const settings = getSettings();
  return {
    indent: style?.indent ?? settings.indent,
    sortKeys: style?.sortKeys,
    escapeUnicode: style?.escapeUnicode,
  };
}

/** Drop per-document runtime state (format style, pending syncs) when a document is closed. */
export function forgetDocumentState(docId: string): void {
  formatStyles.delete(docId);
  cancelPendingModelSync(docId);
  syncTokens.delete(docId);
}

/** Record a fresh parse result. Drops any existing model when the text really changed. */
export function setParsed(docId: string, text: string, value: JsonValue): void {
  const previous = entries.get(docId);
  if (previous && previous.text === text) return;
  // The previous model is detached from the live document; history entries may still
  // reference it, so let the history log enforce its retention budget.
  if (previous?.model) getDocHistory(docId).noteDetachedModel(previous.model, previous.text.length);
  cancelPendingModelSync(docId);
  entries.set(docId, { text, value, model: null });
}

/** Mark the model as representing `text` (after serializing the tree back to text). */
export function markSynced(docId: string, text: string): void {
  const entry = entries.get(docId);
  if (entry) entry.text = text;
}

export function getParsedText(docId: string): string | undefined {
  return entries.get(docId)?.text;
}

export function getValue(docId: string): JsonValue | undefined {
  return entries.get(docId)?.value;
}

/**
 * The value that best represents the document right now:
 * - the live tree model while it has unsynchronized edits,
 * - the parsed value when it matches the current text,
 * - otherwise `undefined` (caller should parse first).
 */
export function currentValue(doc: { id: string; text: string; treeDirty: boolean }): JsonValue | undefined {
  const entry = entries.get(doc.id);
  if (doc.treeDirty && entry?.model) return entry.model.value;
  if (entry && entry.text === doc.text) return entry.value;
  return undefined;
}

/** Returns the model without creating one. */
export function peekModel(docId: string): TreeModel | null {
  return entries.get(docId)?.model ?? null;
}

export function getModel(docId: string): TreeModel | null {
  const entry = entries.get(docId);
  if (!entry) return null;
  if (!entry.model) {
    const settings = getSettings();
    const history = new TreeDocHistory(docId);
    const model = new TreeModel(entry.value, { pageSize: settings.pageSize, expandLevel: settings.expandLevel, history });
    history.bind(model);
    entry.model = model;
  }
  return entry.model;
}

export function dropDoc(docId: string): void {
  const previous = entries.get(docId);
  if (!previous) return;
  if (previous.model) getDocHistory(docId).noteDetachedModel(previous.model, previous.text.length);
  cancelPendingModelSync(docId);
  entries.delete(docId);
}

export function applyToModels(fn: (model: TreeModel) => void): void {
  for (const entry of entries.values()) if (entry.model) fn(entry.model);
}

export function hasModel(docId: string): boolean {
  return !!entries.get(docId)?.model;
}

/* --------------------------- model → code sync --------------------------- */

/**
 * Documents above this size are serialized asynchronously (in slices) when a tree
 * change has to be mirrored into a mounted code editor; the editor is briefly locked
 * meanwhile so no keystrokes can land on stale text. Smaller documents sync
 * synchronously so both panes are always consistent within the same event.
 */
const SYNC_ASYNC_CHARS = 2_000_000;

/** Pending async sync token per document (the token also invalidates superseded runs). */
const syncTokens = new Map<string, number>();
let nextSyncToken = 0;

/** Cancel an in-flight tree→code sync and release any editor lock it holds. */
export function cancelPendingModelSync(docId: string): void {
  if (!syncTokens.has(docId)) return;
  syncTokens.delete(docId);
  getEditor(docId)?.setLocked(false);
}

/** Serialize a model with the document's explicit format style, falling back to settings. */
export function serializeModelSync(docId: string, model: TreeModel): string {
  return stringifySync(model.value, formatOptionsFor(docId), getSettings().naturalSort);
}

function commitModelText(docId: string, model: TreeModel, text: string): void {
  entries.set(docId, { text, value: model.value, model });
  const state = useAppStore.getState();
  state.setText(docId, text);
  state.setTreeDirty(docId, false);
  state.setParse(docId, { status: 'valid' });
  // Update a mounted code pane directly (external sync, never recorded as a user edit).
  getEditor(docId)?.syncText(text);
}

function scheduleModelSync(docId: string, model: TreeModel): void {
  const token = ++nextSyncToken;
  syncTokens.set(docId, token);
  useAppStore.getState().setTreeDirty(docId, true);
  getEditor(docId)?.setLocked(true);
  void (async () => {
    try {
      // Yield first so the tree edit paints immediately, then serialize in slices.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (syncTokens.get(docId) !== token) return;
      const live = entries.get(docId);
      if (!live || live.model !== model) return;
      const text = await stringifyAsync(model.value, formatOptionsFor(docId), getSettings().naturalSort);
      // A newer tree edit bumped the token (or the model was detached): discard this result.
      if (syncTokens.get(docId) !== token) return;
      const latest = entries.get(docId);
      if (!latest || latest.model !== model) return;
      if (!useAppStore.getState().docs.some((doc) => doc.id === docId)) return;
      commitModelText(docId, model, text);
    } catch {
      // Serialization failed or the document closed; the model remains authoritative.
    } finally {
      if (syncTokens.get(docId) === token) {
        syncTokens.delete(docId);
        getEditor(docId)?.setLocked(false);
      }
    }
  })();
}

/**
 * Push a tree change into a mounted code editor so both panes of a split view never
 * diverge. Small documents serialize synchronously; large ones use a sliced async
 * serialization while the code editor is temporarily read-only.
 */
export function syncModelToCode(docId: string, model: TreeModel): void {
  const editor = getEditor(docId);
  if (!editor) return;
  const doc = useAppStore.getState().docs.find((entry) => entry.id === docId);
  if (!doc) return;
  if (doc.text.length > SYNC_ASYNC_CHARS) {
    scheduleModelSync(docId, model);
    return;
  }
  // Supersede any pending async sync without letting its finally block touch the lock later.
  syncTokens.delete(docId);
  const text = serializeModelSync(docId, model);
  commitModelText(docId, model, text);
  editor.setLocked(false);
}

/**
 * Apply an undo/redo step of a tree operation.
 *
 * The step mutates the TreeModel it was recorded on. Afterwards the document is
 * reconciled with that model:
 *  - if the model is still the live one and no code editor is on screen, the text
 *    simply stays marked dirty (serialized lazily, like a normal tree edit),
 *  - if a code editor is mounted (code view or split view), the model is serialized
 *    into the editor and text (with the document's format style),
 *  - otherwise (undo issued from a visual view after the model was detached by code
 *    edits in between) the model's value is serialized and adopted as the live state.
 */
function applyTreeHistoryStep(docId: string, model: TreeModel, run: () => void): void {
  run();
  const state = useAppStore.getState();
  const doc = state.docs.find((entry) => entry.id === docId);
  if (!doc) return;
  const live = entries.get(docId);
  const codeMounted = !!getEditor(docId);
  if (live && live.model === model && !codeMounted) {
    state.setTreeDirty(docId, true);
    return;
  }
  if (codeMounted) {
    syncModelToCode(docId, model);
    return;
  }
  const text = serializeModelSync(docId, model);
  commitModelText(docId, model, text);
}

/**
 * Undo/redo controller handed to each TreeModel created for a document. It
 * records tree operations into the document-wide history log instead of a
 * private stack, so code and tree edits share one chronological undo order.
 */
class TreeDocHistory implements HistoryController {
  private model: TreeModel | null = null;
  private batch: { label: string; redo: (() => void)[]; undo: (() => void)[] } | null = null;
  private readonly docHistory: DocumentHistory;

  constructor(
    private readonly docId: string,
    docHistory?: DocumentHistory,
  ) {
    this.docHistory = docHistory ?? getDocHistory(docId);
  }

  bind(model: TreeModel): void {
    this.model = model;
  }

  get canUndo(): boolean {
    return this.docHistory.snapshot.canUndo;
  }

  get canRedo(): boolean {
    return this.docHistory.snapshot.canRedo;
  }

  get undoLabel(): string | null {
    return this.docHistory.snapshot.undoLabel;
  }

  get redoLabel(): string | null {
    return this.docHistory.snapshot.redoLabel;
  }

  exec(label: string, redo: () => void, undo: () => void): void {
    redo();
    if (this.batch) {
      this.batch.redo.push(redo);
      this.batch.undo.push(undo);
      return;
    }
    this.record(label, [redo], [undo]);
  }

  beginBatch(label: string): void {
    if (!this.batch) this.batch = { label, redo: [], undo: [] };
  }

  endBatch(): void {
    const batch = this.batch;
    this.batch = null;
    if (batch && batch.undo.length) this.record(batch.label, batch.redo, batch.undo);
  }

  undo(): string | null {
    return this.docHistory.undo();
  }

  redo(): string | null {
    return this.docHistory.redo();
  }

  clear(): void {
    this.batch = null;
    this.docHistory.clear();
  }

  private record(label: string, redoFns: (() => void)[], undoFns: (() => void)[]): void {
    const model = this.model;
    if (!model) return;
    model.afterEdit();
    // Small documents keep a persisted text-snapshot history; capture the state after
    // this operation (serializing is cheap at this size and happens on every tree op).
    let snapshot: string | undefined;
    const doc = useAppStore.getState().docs.find((entry) => entry.id === this.docId);
    if (doc && doc.text.length <= LIMITS.historySnapshotMaxChars) {
      const text = serializeModelSync(this.docId, model);
      if (text.length <= LIMITS.historySnapshotMaxChars) snapshot = text;
    }
    voidHistoryRecord(this.docId, this.docHistory, model, label, redoFns, undoFns, snapshot);
    // In a split view with a code pane, mirror the edit right away so the code editor
    // never keeps showing stale text that a following keystroke would build on.
    syncModelToCode(this.docId, model);
  }
}

/** Test hook: a tree history controller writing to a caller-supplied log. */
export function createTreeDocHistory(docId: string, history: DocumentHistory): HistoryController & { bind(model: TreeModel): void } {
  return new TreeDocHistory(docId, history);
}

function voidHistoryRecord(
  docId: string,
  docHistory: DocumentHistory,
  model: TreeModel,
  label: string,
  redoFns: (() => void)[],
  undoFns: (() => void)[],
  snapshot?: string,
): void {
  docHistory.record({
    label,
    origin: 'tree',
    retain: model,
    snapshot,
    undo: () =>
      applyTreeHistoryStep(docId, model, () => {
        for (let index = undoFns.length - 1; index >= 0; index--) undoFns[index]();
        model.afterEdit();
      }),
    redo: () =>
      applyTreeHistoryStep(docId, model, () => {
        for (const fn of redoFns) fn();
        model.afterEdit();
      }),
  });
}
