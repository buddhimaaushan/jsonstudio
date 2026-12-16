import { EditorView, Decoration, type DecorationSet, GutterMarker, gutter, placeholder as placeholderExtension, keymap } from '@codemirror/view';
import { EditorState, RangeSet, StateEffect, StateField, type Extension } from '@codemirror/state';
import { syntaxHighlighting, HighlightStyle, bracketMatching, indentUnit } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { json } from '@codemirror/lang-json';
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from '@codemirror/autocomplete';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import {
  lineNumbers,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  highlightActiveLine,
  hoverTooltip,
} from '@codemirror/view';
import { search, searchKeymap } from '@codemirror/search';
import type { JsonError } from '../../lib/json/parse';
import { isRawNumber } from '../../lib/json/rawNumber';

/* --------------------------------- theme --------------------------------- */

/** One theme for light and dark: every colour is a CSS variable switched by the `.dark` class. */
export const jsonTheme: Extension = EditorView.theme(
  {
    '&': { height: '100%', backgroundColor: 'transparent', color: 'var(--fg)' },
    '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.65' },
    '.cm-content': { padding: '12px 0 30vh 0', caretColor: 'var(--accent)' },
    '.cm-line': { padding: '0 16px 0 8px' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: 'var(--accent-soft-strong) !important',
    },
    '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--fg-subtle)', borderRight: '1px solid var(--line)' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 14px', minWidth: '36px', fontSize: '0.85em' },
    '.cm-activeLine': { backgroundColor: 'var(--surface-hover)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--fg-muted)' },
    '.cm-matchingBracket': { backgroundColor: 'var(--accent-soft-strong) !important', color: 'inherit !important', outline: 'none' },
    '.cm-nonmatchingBracket': { backgroundColor: 'rgba(220,38,38,.25) !important', color: 'inherit !important', outline: 'none' },
    '.cm-foldPlaceholder': {
      backgroundColor: 'var(--surface-3)',
      border: '1px solid var(--line)',
      color: 'var(--fg-muted)',
      borderRadius: '4px',
    },
    '.cm-error-line': { backgroundColor: 'rgba(220,38,38,.08)' },
    '.cm-error-token': { backgroundColor: 'rgba(220,38,38,.28)', borderBottom: '2px solid var(--err)', borderRadius: '2px' },
    // Keep CodeMirror's floating layers below app chrome (side panel z-30) and
    // modal overlays (z-40+). CodeMirror's base theme uses z-index 300/500.
    '.cm-tooltip': {
      zIndex: 30,
      backgroundColor: 'var(--surface-2)',
      color: 'var(--fg)',
      border: '1px solid var(--line-strong)',
      borderRadius: '8px',
      boxShadow: 'var(--shadow-panel)',
      fontSize: '13px',
      overflow: 'hidden',
    },
    '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--accent-soft-strong)', color: 'var(--fg)' },
    '.cm-tooltip-autocomplete ul li': { padding: '4px 10px', display: 'flex', gap: '10px', alignItems: 'center' },
    '.cm-completionLabel': { fontFamily: 'var(--font-mono)' },
    '.cm-completionDetail': { color: 'var(--fg-subtle)', fontStyle: 'normal', fontSize: '11px', marginLeft: 'auto' },
    '.cm-panels': { zIndex: 20, backgroundColor: 'var(--surface-2)', color: 'var(--fg)' },
    '.cm-panels-top .cm-panel': { borderBottom: '1px solid var(--line)' },
    '.cm-panels-bottom .cm-panel': { borderTop: '1px solid var(--line)' },
    '.cm-panel.cm-search': { padding: '8px 12px', fontSize: '13px', display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' },
    '.cm-panel.cm-search input, .cm-panel.cm-search button': {
      font: 'inherit',
      backgroundColor: 'var(--bg)',
      color: 'var(--fg)',
      border: '1px solid var(--line)',
      borderRadius: '6px',
      padding: '3px 8px',
    },
    '.cm-panel.cm-search button:hover': { backgroundColor: 'var(--surface-3)' },
    '.cm-panel.cm-search label': {
      fontSize: '12px',
      color: 'var(--fg-muted)',
      display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      marginLeft: '6px',
    },
    '.cm-searchMatch': { backgroundColor: 'rgba(250,204,21,.28)', outline: '1px solid rgba(250,204,21,.55)' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--accent-soft-strong)' },
    '.cm-placeholder': { color: 'var(--fg-subtle)' },
    '.cm-error-gutter': { width: '16px' },
    '.cm-error-gutter .cm-gutterElement': {
      color: 'var(--err)',
      padding: '0',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '12px',
    },
  },
  { dark: true },
);

export const jsonHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.propertyName, color: 'var(--j-key)' },
    { tag: [tags.string, tags.special(tags.string)], color: 'var(--j-string)' },
    { tag: tags.number, color: 'var(--j-number)' },
    { tag: tags.bool, color: 'var(--j-boolean)' },
    { tag: tags.null, color: 'var(--j-null)' },
    { tag: [tags.punctuation, tags.bracket], color: 'var(--j-punct)' },
    { tag: tags.invalid, color: 'var(--err)' },
    { tag: tags.comment, color: 'var(--fg-subtle)', fontStyle: 'italic' },
  ]),
);

/* ------------------------------ error markers ----------------------------- */

const setErrorDecorations = StateEffect.define<DecorationSet>();
const setErrorMarkers = StateEffect.define<RangeSet<GutterMarker>>();

export const errorField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    value = value.map(transaction.changes);
    for (const effect of transaction.effects) if (effect.is(setErrorDecorations)) value = effect.value;
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

class ErrorMarker extends GutterMarker {
  toDOM() {
    const span = document.createElement('span');
    span.textContent = '⚠';
    return span;
  }
}

export const errorGutterField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(value, transaction) {
    value = value.map(transaction.changes);
    for (const effect of transaction.effects) if (effect.is(setErrorMarkers)) value = effect.value;
    return value;
  },
  provide: (field) => gutter({ class: 'cm-error-gutter', markers: (view) => view.state.field(field) }),
});

let currentError: JsonError | null = null;

/** Dispatch the parse error (or null) to an editor view. */
export function applyError(view: EditorView, error: JsonError | null): void {
  currentError = error;
  if (!error) {
    view.dispatch({ effects: [setErrorDecorations.of(Decoration.none), setErrorMarkers.of(RangeSet.empty)] });
    return;
  }
  const doc = view.state.doc;
  const lineNumber = Math.max(1, Math.min(error.line, doc.lines));
  const line = doc.line(lineNumber);
  const from = Math.min(line.from + Math.max(0, error.column - 1), line.to);
  const rest = view.state.sliceDoc(from, Math.min(line.to, from + 60));
  const match = /^\S+/.exec(rest);
  const to = Math.min(line.to, from + (match ? match[0].length : 1));
  const ranges = [Decoration.line({ class: 'cm-error-line' }).range(line.from)];
  const end = Math.min(doc.length, Math.max(from + 1, to));
  if (end > from) ranges.push(Decoration.mark({ class: 'cm-error-token' }).range(from, end));
  const decorations = Decoration.set(ranges);
  const markers = RangeSet.of([new ErrorMarker().range(line.from)]);
  view.dispatch({ effects: [setErrorDecorations.of(decorations), setErrorMarkers.of(markers)] });
}

export const errorHover = hoverTooltip((view, pos) => {
  if (!currentError) return null;
  const line = view.state.doc.lineAt(pos);
  if (line.number !== currentError.line) return null;
  return {
    pos: line.from,
    end: line.to,
    above: true,
    create: () => {
      const dom = document.createElement('div');
      dom.className = 'max-w-sm px-3 py-2 text-xs leading-relaxed text-err';
      dom.textContent = currentError?.message ?? '';
      return { dom };
    },
  };
});

/* ------------------------------- completions ------------------------------ */

export interface KeyIndex {
  keys: string[];
  values: Map<string, string[]>;
}

const KEY_BUDGET = 30000;

/** Collect property names and sample string values from the parsed document for autocompletion. */
export function buildKeyIndex(value: unknown): KeyIndex {
  const counts = new Map<string, number>();
  const values = new Map<string, Map<string, number>>();
  let visited = 0;
  const stack: unknown[] = [value];
  while (stack.length && visited < KEY_BUDGET) {
    const current = stack.pop();
    if (!current || typeof current !== 'object' || isRawNumber(current)) continue;
    visited++;
    if (Array.isArray(current)) {
      for (const item of current) if (item && typeof item === 'object' && !isRawNumber(item)) stack.push(item);
      continue;
    }
    for (const key of Object.keys(current as Record<string, unknown>)) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      const item = (current as Record<string, unknown>)[key];
      if (typeof item === 'string') {
        let bucket = values.get(key);
        if (!bucket) values.set(key, (bucket = new Map()));
        if (bucket.size < 8) bucket.set(item, 1);
      } else if (item && typeof item === 'object' && !isRawNumber(item)) stack.push(item);
    }
  }
  const keys = [...counts.keys()].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0));
  return { keys, values: new Map([...values.entries()].map(([key, bucket]) => [key, [...bucket.keys()]])) };
}

const quoteCompletion = (value: string, detail: string): Completion => ({ label: value, detail, type: 'text', apply: JSON.stringify(value) });
const literalCompletion = (value: string): Completion => ({ label: value, type: 'keyword', detail: 'literal' });

export function jsonCompletions(getIndex: () => KeyIndex | null): (context: CompletionContext) => CompletionResult | null {
  return (context) => {
    const { state, pos } = context;
    const line = state.doc.lineAt(pos);
    const before = state.sliceDoc(line.from, pos);
    const word = context.matchBefore(/[\w$.:-]*/);
    if (!word) return null;
    if (word.from === word.to && !context.explicit) return null;
    const index = getIndex();
    const keyPosition = /(?:^|[{,])\s*"[^"]*$/.test(before);
    const valuePosition = /:\s*"[^"]*$/.test(before);
    const barePosition = /(?:^|[:,\[])\s*$/.test(before);
    const options: Completion[] = [];
    const needle = word.text.toLowerCase();
    if (keyPosition) {
      for (const key of index?.keys ?? []) {
        if (!needle || key.toLowerCase().startsWith(needle)) options.push(quoteCompletion(key, 'key'));
      }
    } else if (valuePosition) {
      const keyMatch = /"((?:[^"\\]|\\.)*)"\s*:\s*"[^"]*$/.exec(before);
      const key = keyMatch?.[1];
      for (const value of (key && index?.values.get(key)) ?? []) {
        if (!needle || value.toLowerCase().startsWith(needle)) options.push(quoteCompletion(value, 'value'));
      }
      options.push(literalCompletion('null'));
    } else if (barePosition) {
      options.push(literalCompletion('true'), literalCompletion('false'), literalCompletion('null'));
    }
    if (!options.length) return null;
    return { from: word.from, options, validFor: /^[\w$.:-]*$/ };
  };
}

/* ------------------------------ base extensions --------------------------- */

export interface EditorSettings {
  fontSize: number;
  lineWrap: boolean;
  showLineNumbers: boolean;
  highlightActiveLine: boolean;
  autocomplete: boolean;
  indentUnit: string;
  completionSource?: CompletionSource;
}

export function staticExtensions(): Extension {
  return [
    json(),
    jsonTheme,
    jsonHighlight,
    EditorView.contentAttributes.of({ 'aria-label': 'JSON document editor', 'aria-multiline': 'true' }),
    drawSelection(),
    dropCursor(),
    rectangularSelection(),
    crosshairCursor(),
    highlightSpecialChars(),
    EditorState.allowMultipleSelections.of(true),
    bracketMatching(),
    closeBrackets(),
    search({ top: true }),
    errorField,
    errorGutterField,
    errorHover,
    placeholderExtension('Start typing JSON, or drop a file anywhere…'),
    // Undo/redo (Mod-z, Mod-Shift-z, Mod-y) is bound in CodeEditor to the document-wide history log.
    keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...completionKeymap, indentWithTab]),
  ];
}

export function dynamicExtensions(settings: EditorSettings): Extension {
  return [
    EditorView.theme({ '&': { fontSize: `${settings.fontSize}px` } }),
    indentUnit.of(settings.indentUnit),
    autocompletion({
      activateOnTyping: settings.autocomplete,
      maxRenderedOptions: 30,
      override: settings.completionSource ? [settings.completionSource] : undefined,
    }),
    settings.lineWrap ? EditorView.lineWrapping : [],
    settings.showLineNumbers ? lineNumbers() : [],
    settings.highlightActiveLine ? [highlightActiveLine(), highlightActiveLineGutter()] : [],
  ];
}
