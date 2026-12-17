import { EditorView, keymap, type ViewUpdate } from '@codemirror/view';
import { Annotation, Compartment, EditorState, Prec } from '@codemirror/state';
import { openSearchPanel } from '@codemirror/search';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useAppStore } from '../../store/app';
import { getSettings, useSettingsStore } from '../../store/settings';
import { useEditorMeta } from '../../store/editorMeta';
import { getValue } from '../../model/registry';
import { getSavedEditorState, registerEditor, saveEditorState } from '../../model/editorRegistry';
import { getDocHistory, type TextChange } from '../../model/docHistory';
import { applyFormat, applyTextHistory, downloadDocument, redo, saveToDisk, switchMode, undo } from '../../commands';
import { applyError, buildKeyIndex, dynamicExtensions, jsonCompletions, staticExtensions, type KeyIndex } from './cm';
import { formatBytes } from '../../lib/utils';
import { LIMITS, LIMIT_LABELS } from '../../lib/limits';
import { toast } from 'sonner';
import { Code2, ListTree } from 'lucide-react';
import { Button } from '../ui/Button';

const LARGE_DOC = 20 * 1024 * 1024;

/** Marks transactions that mirror external document state (never recorded as user edits). */
const externalSync = Annotation.define<boolean>();
/** Optional explicit history label for programmatic whole-text edits (Format, Repair, tools). */
const historyLabel = Annotation.define<string>();

function editorKeymap(docId: string) {
  return Prec.high(
    keymap.of([
      // Undo/redo drive the document-wide log so tree edits are undoable here too.
      { key: 'Mod-z', run: () => (undo(), true) },
      { key: 'Mod-Shift-z', run: () => (redo(), true) },
      { key: 'Mod-y', run: () => (redo(), true) },
      { key: 'Mod-Enter', run: () => (void applyFormat({}), true) },
      { key: 'Shift-Alt-f', run: () => (void applyFormat({}), true) },
      { key: 'Mod-s', run: () => (void downloadDocument(docId), true) },
      { key: 'Mod-Shift-s', run: () => (void saveToDisk(docId), true) },
    ]),
  );
}

/** Record a CodeMirror transaction in the document history log (typing bursts are grouped there). */
function recordTextChange(docId: string, update: ViewUpdate): void {
  const forward: TextChange[] = [];
  update.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    forward.push({ from: fromA, to: toA, insert: inserted.toString() });
  });
  if (!forward.length) return;
  const backward: TextChange[] = [];
  // invert() takes the document as it was before the change and yields the change that restores it.
  update.changes.invert(update.startState.doc).iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    backward.push({ from: fromA, to: toA, insert: inserted.toString() });
  });
  const single = forward.length === 1 && backward.length === 1;
  const explicitLabel = update.transactions.map((transaction) => transaction.annotation(historyLabel)).find((value) => !!value);
  const label = explicitLabel ?? 'Edit text';
  const groupable =
    !explicitLabel &&
    single &&
    forward[0].to - forward[0].from <= 1 &&
    backward[0].to - backward[0].from <= 1 &&
    forward[0].insert.length <= 1 &&
    backward[0].insert.length <= 1;
  getDocHistory(docId).recordTextChange(label, forward, backward, groupable, (groups) => applyTextHistory(docId, groups));
}

export function CodeEditor({ docId }: { docId: string }) {
  const doc = useAppStore((state) => state.docs.find((entry) => entry.id === docId));
  const fontSize = useSettingsStore((state) => state.fontSize);
  const lineWrap = useSettingsStore((state) => state.lineWrap);
  const showLineNumbers = useSettingsStore((state) => state.showLineNumbers);
  const highlightActiveLine = useSettingsStore((state) => state.highlightActiveLine);
  const autocomplete = useSettingsStore((state) => state.autocomplete);
  const indent = useSettingsStore((state) => state.indent);
  const searchRequest = useAppStore((state) => state.searchRequest);
  const goToRequest = useAppStore((state) => state.goToRequest);
  const clearGoTo = useAppStore((state) => state.clearGoTo);

  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const pushedText = useRef('');
  const keyIndex = useRef<KeyIndex | null>(null);
  const dynamic = useRef(new Compartment());
  const keys = useRef(new Compartment());
  /** Read-only toggle used while a background tree→code sync is pending. */
  const lock = useRef(new Compartment());
  const pushTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastSearchRequest = useRef(searchRequest);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [forceEditor, setForceEditor] = useState(false);

  const text = doc?.text;
  const parse = doc?.parse;
  const tooLarge = !!text && text.length > LIMITS.codeEditorChars;
  // Deeply nested (or huge) documents scroll horizontally so indentation stays aligned instead
  // of wrapping into unreadable lines. Line wrap remains the default for normal documents.
  const deepIndent = useMemo(() => {
    if (!text) return false;
    if (text.length > 2_000_000) return true;
    return /(?:^|\n)[ \t]{24,}\S/.test(text);
  }, [text]);
  const wrapLines = lineWrap && !deepIndent;

  useEffect(() => {
    setForceEditor(false);
  }, [docId]);

  useEffect(() => {
    const parent = containerRef.current;
    const current = useAppStore.getState().docs.find((entry) => entry.id === docId);
    if (!parent || !current) return;
    // Above the safe ceiling CodeMirror is not mounted unless the user explicitly overrides.
    if (!forceEditor && current.text.length > LIMITS.codeEditorChars) return;

    const pushNow = () => {
      clearTimeout(pushTimer.current);
      const view = viewRef.current;
      if (!view) return;
      const next = view.state.doc.toString();
      pushedText.current = next;
      useAppStore.getState().setText(docId, next);
    };
    const schedulePush = () => {
      clearTimeout(pushTimer.current);
      pushTimer.current = setTimeout(pushNow, 160);
    };

    const indentUnit = indent === 'tab' ? '\t' : ' '.repeat(indent);
    const saved = getSavedEditorState(docId);
    // Undo/redo lives in the document-level history log. Restore the previous
    // editor state (selection, scroll) only when the text still matches.
    let applyingHistory = false;
    const state =
      saved && saved.doc.toString() === current.text
        ? saved
        : EditorState.create({
        doc: current.text,
        extensions: [
          staticExtensions(),
          dynamic.current.of(
            dynamicExtensions({ ...getSettings(), lineWrap: wrapLines, indentUnit, completionSource: jsonCompletions(() => keyIndex.current) }),
          ),
          keys.current.of(editorKeymap(docId)),
          lock.current.of([]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const external = update.transactions.some((transaction) => transaction.annotation(externalSync) === true);
              if (!external && !applyingHistory) {
                schedulePush();
                recordTextChange(docId, update);
              }
            }
            if (update.docChanged || update.selectionSet) {
              const range = update.state.selection.main;
              const line = update.state.doc.lineAt(range.head);
              useEditorMeta
                .getState()
                .setCursor(docId, { line: line.number, column: range.head - line.from + 1, length: range.to - range.from });
            }
          }),
        ],
      });

    const view = new EditorView({ state, parent });
    viewRef.current = view;
    pushedText.current = current.text;

    const unregister = registerEditor(docId, {
      focus: () => view.focus(),
      applyChanges: (groups) => {
        applyingHistory = true;
        try {
          for (const group of groups) {
            view.dispatch({ changes: group.map((change) => ({ from: change.from, to: change.to, insert: change.insert })) });
          }
        } finally {
          applyingHistory = false;
        }
        pushNow();
      },
      syncText: (next) => {
        clearTimeout(pushTimer.current);
        pushedText.current = next;
        if (view.state.doc.toString() === next) return;
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next }, annotations: externalSync.of(true) });
      },
      setLocked: (locked) => {
        view.dispatch({ effects: lock.current.reconfigure(locked ? [EditorView.editable.of(false)] : []) });
      },
      replaceText: (next, label) => {
        pushedText.current = next;
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: next },
          annotations: label ? historyLabel.of(label) : [],
        });
      },
      goTo: (line, column) => {
        const target = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)));
        const pos = Math.min(target.from + Math.max(0, column - 1), target.to);
        view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
        view.focus();
      },
      getText: () => view.state.doc.toString(),
      flush: () => pushNow(),
    });

    return () => {
      clearTimeout(pushTimer.current);
      // Persist pending edits before the editor goes away.
      const pending = view.state.doc.toString();
      if (pending !== useAppStore.getState().docs.find((entry) => entry.id === docId)?.text) useAppStore.getState().setText(docId, pending);
      saveEditorState(docId, view.state);
      unregister();
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, forceEditor]);

  // External text changes (tree edits, tools, repair, format) replace the document.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || text === undefined) return;
    if (text !== pushedText.current) {
      pushedText.current = text;
      // Mirror external state (tree undo/redo sync, history navigation) without recording an edit.
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, annotations: externalSync.of(true) });
    }
  }, [text, docId]);

  useEffect(() => {
    const view = viewRef.current;
    if (view) applyError(view, parse?.status === 'error' ? parse.error ?? null : null);
  }, [parse, docId]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: dynamic.current.reconfigure(
        dynamicExtensions({
          fontSize,
          lineWrap: wrapLines,
          showLineNumbers,
          highlightActiveLine,
          autocomplete,
          indentUnit: indent === 'tab' ? '\t' : ' '.repeat(indent),
          completionSource: jsonCompletions(() => keyIndex.current),
        }),
      ),
    });
  }, [fontSize, wrapLines, lineWrap, showLineNumbers, highlightActiveLine, autocomplete, indent, docId]);

  // Autocomplete key index (built from the parsed document, small and medium documents only).
  const parseStatus = parse?.status;
  useEffect(() => {
    if (parseStatus !== 'valid' || !text) return;
    if (text.length > 3_000_000) {
      keyIndex.current = null;
      return;
    }
    const timer = setTimeout(() => {
      keyIndex.current = buildKeyIndex(getValue(docId));
    }, 300);
    return () => clearTimeout(timer);
  }, [parseStatus, text, docId]);

  useEffect(() => {
    if (searchRequest === lastSearchRequest.current) return;
    lastSearchRequest.current = searchRequest;
    const view = viewRef.current;
    const state = useAppStore.getState();
    if (view && state.activeId === docId && state.mode === 'code') openSearchPanel(view);
  }, [searchRequest, docId]);

  useEffect(() => {
    if (!goToRequest || goToRequest.docId !== docId) return;
    const view = viewRef.current;
    if (view) {
      const target = view.state.doc.line(Math.max(1, Math.min(goToRequest.line, view.state.doc.lines)));
      const pos = Math.min(target.from + Math.max(0, goToRequest.column - 1), target.to);
      view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
      view.focus();
    }
    clearGoTo();
  }, [goToRequest, docId, clearGoTo]);

  const showBanner = !!text && text.length > LARGE_DOC && !bannerDismissed;

  if (tooLarge && !forceEditor) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <Code2 className="h-6 w-6" />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-fg">This document is too large for the code editor</h2>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-fg-muted">
            The code view is disabled above {LIMIT_LABELS.codeEditor} to keep the app responsive — this document is {formatBytes(text!.length)}.
            Use the <b>Tree</b>, <b>Form</b> or <b>Table</b> view to browse and edit it.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button variant="primary" icon={<ListTree />} onClick={() => void switchMode('tree')}>
            Open tree view
          </Button>
          <Button
            variant="secondary"
            icon={<Code2 />}
            onClick={() => {
              toast.warning('Opening the code editor for a very large document may freeze this tab');
              setForceEditor(true);
            }}
          >
            Open code editor anyway
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {showBanner && (
        <div className="flex items-center gap-3 border-b border-line bg-warn/10 px-4 py-2 text-xs text-warn">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span className="flex-1">
            This document is large ({formatBytes(text.length)}). The <b>Tree</b> view stays fast on huge documents.
          </span>
          <button type="button" className="rounded-md px-2 py-1 font-medium hover:bg-warn/20" onClick={() => void switchMode('tree')}>
            Open tree view
          </button>
          <button type="button" className="rounded-md p-1 hover:bg-warn/20" aria-label="Dismiss" onClick={() => setBannerDismissed(true)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      <div ref={containerRef} className="min-h-0 flex-1 overflow-hidden" />
    </div>
  );
}
