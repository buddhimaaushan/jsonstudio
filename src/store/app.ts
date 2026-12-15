import { create } from 'zustand';
import type { JsonError } from '../lib/json/parse';
import type { PathSegment } from '../lib/json/types';
import type { SchemaIssue } from '../lib/json/schema-types';

export type Mode = 'code' | 'tree' | 'form' | 'table';
export type DialogId = 'open' | 'settings' | 'shortcuts' | 'convert' | 'sort' | 'share' | 'about' | 'edit-string' | 'go-to' | 'compare' | 'analyze';
export type PanelId = 'query' | 'schema' | 'stats';

export type ParseStatus = 'idle' | 'valid' | 'error';

export interface ParseState {
  status: ParseStatus;
  error?: JsonError;
  /** Object paths that appeared more than once in the source text. */
  duplicates?: import('../lib/json/types').JsonPath[];
}

export interface DocSource {
  kind: 'file' | 'url' | 'sample' | 'shared' | 'blank' | 'paste';
  label?: string;
}

export interface Doc {
  id: string;
  name: string;
  text: string;
  parse: ParseState;
  /** The tree/form/table views changed data that is not yet serialized into `text`. */
  treeDirty: boolean;
  /** Text as of the last explicit save/download – used for the unsaved indicator. */
  savedText: string;
  source: DocSource;
  createdAt: number;
}

export type SchemaStatus = 'idle' | 'validating' | 'done' | 'error';

export interface SchemaState {
  text: string;
  enabled: boolean;
  status: SchemaStatus;
  issues: SchemaIssue[];
  message: string;
}

export interface BusyState {
  message: string;
  detail?: string;
}

/** What the large-file analyzer is streaming: a local File or a remote URL. */
export type AnalysisTarget = { kind: 'file'; file: File } | { kind: 'url'; url: string };

export interface AppState {
  hydrated: boolean;
  docs: Doc[];
  activeId: string | null;

  mode: Mode;
  split: boolean;
  secondMode: Mode;
  splitRatio: number;
  panel: PanelId | null;
  dialog: DialogId | null;
  paletteOpen: boolean;
  /** Which tab the Open dialog should show when it next opens. */
  openDialogTab: 'file' | 'url' | 'paste' | 'samples';
  setOpenDialogTab: (tab: 'file' | 'url' | 'paste' | 'samples') => void;
  busy: BusyState | null;
  /** increments to ask the active view to open its search bar */
  searchRequest: number;
  /** increments to ask the code editor of a document to jump to a position */
  goToRequest: { docId: string; line: number; column: number } | null;
  schema: SchemaState;
  /** increments whenever a dialog wants the long-string editor with this payload */
  stringEditor: { docId: string; path: PathSegment[]; value: string } | null;
  /** Source being streamed by the large-file analyzer. */
  analysisTarget: AnalysisTarget | null;

  hydrate: (docs: Doc[], activeId: string | null) => void;
  createDoc: (options: { text: string; name: string; source: DocSource; savedText?: string; activate?: boolean }) => string;
  closeDoc: (id: string) => void;
  closeOtherDocs: (id: string) => void;
  setActive: (id: string) => void;
  renameDoc: (id: string, name: string) => void;
  moveDoc: (id: string, toIndex: number) => void;
  setText: (id: string, text: string) => void;
  setParse: (id: string, parse: ParseState) => void;
  setTreeDirty: (id: string, dirty: boolean) => void;
  markSaved: (id: string) => void;
  setMode: (mode: Mode) => void;
  setSecondMode: (mode: Mode) => void;
  setSplit: (split: boolean) => void;
  setSplitRatio: (ratio: number) => void;
  togglePanel: (panel: PanelId) => void;
  setPanel: (panel: PanelId | null) => void;
  setDialog: (dialog: DialogId | null) => void;
  setPaletteOpen: (open: boolean) => void;
  setBusy: (busy: BusyState | null) => void;
  requestSearch: () => void;
  requestGoTo: (docId: string, line: number, column: number) => void;
  clearGoTo: () => void;
  setSchema: (patch: Partial<SchemaState>) => void;
  openStringEditor: (payload: { docId: string; path: PathSegment[]; value: string }) => void;
  closeStringEditor: () => void;
  setAnalysisTarget: (target: AnalysisTarget | null) => void;
}

export const emptyParse: ParseState = { status: 'idle' };

export const useAppStore = create<AppState>()((set, get) => ({
  hydrated: false,
  docs: [],
  activeId: null,
  mode: 'code',
  split: false,
  secondMode: 'tree',
  splitRatio: 0.5,
  panel: null,
  dialog: null,
  paletteOpen: false,
  openDialogTab: 'file',
  setOpenDialogTab: (tab) => set({ openDialogTab: tab }),
  busy: null,
  searchRequest: 0,
  goToRequest: null,
  schema: { text: '{\n  "$schema": "http://json-schema.org/draft-07/schema#",\n  "type": "object"\n}', enabled: false, status: 'idle', issues: [], message: '' },
  stringEditor: null,
  analysisTarget: null,

  hydrate: (docs, activeId) => set({ docs, activeId, hydrated: true }),

  createDoc: ({ text, name, source, savedText, activate = true }) => {
    const id = crypto.randomUUID();
    const taken = new Set(get().docs.map((doc) => doc.name));
    let finalName = name || 'untitled.json';
    if (taken.has(finalName)) {
      const dot = finalName.lastIndexOf('.');
      const base = dot > 0 ? finalName.slice(0, dot) : finalName;
      const ext = dot > 0 ? finalName.slice(dot) : '';
      let index = 2;
      while (taken.has(`${base} ${index}${ext}`)) index++;
      finalName = `${base} ${index}${ext}`;
    }
    const doc: Doc = { id, name: finalName, text, parse: emptyParse, treeDirty: false, savedText: savedText ?? '', source, createdAt: Date.now() };
    set((state) => ({ docs: [...state.docs, doc], activeId: activate ? id : state.activeId }));
    return id;
  },

  closeDoc: (id) =>
    set((state) => {
      const index = state.docs.findIndex((doc) => doc.id === id);
      if (index < 0) return state;
      const docs = state.docs.filter((doc) => doc.id !== id);
      let activeId = state.activeId;
      if (activeId === id) activeId = docs[Math.min(index, docs.length - 1)]?.id ?? null;
      return { docs, activeId };
    }),

  closeOtherDocs: (id) => set((state) => ({ docs: state.docs.filter((doc) => doc.id === id), activeId: id })),

  setActive: (id) => set((state) => (state.activeId === id ? state : { activeId: id })),

  renameDoc: (id, name) =>
    set((state) => ({ docs: state.docs.map((doc) => (doc.id === id ? { ...doc, name: name.trim() || doc.name } : doc)) })),

  moveDoc: (id, toIndex) =>
    set((state) => {
      const from = state.docs.findIndex((doc) => doc.id === id);
      if (from < 0) return state;
      const docs = state.docs.slice();
      const [moved] = docs.splice(from, 1);
      docs.splice(Math.max(0, Math.min(toIndex, docs.length)), 0, moved);
      return { docs };
    }),

  setText: (id, text) =>
    set((state) => {
      const doc = state.docs.find((entry) => entry.id === id);
      if (!doc || doc.text === text) return state;
      // The parsed value is no longer guaranteed to match the text. Mark it idle
      // so visual views re-parse before using it (prevents a stale-tree race).
      const parse = doc.parse.status === 'error' ? doc.parse : { status: 'idle' as const };
      return { docs: state.docs.map((entry) => (entry.id === id ? { ...entry, text, parse } : entry)) };
    }),

  setParse: (id, parse) =>
    set((state) => {
      const doc = state.docs.find((entry) => entry.id === id);
      if (!doc || (doc.parse.status === parse.status && doc.parse.error === parse.error && doc.parse.duplicates === parse.duplicates)) return state;
      return { docs: state.docs.map((entry) => (entry.id === id ? { ...entry, parse } : entry)) };
    }),

  setTreeDirty: (id, dirty) =>
    set((state) => {
      const doc = state.docs.find((entry) => entry.id === id);
      if (!doc || doc.treeDirty === dirty) return state;
      return { docs: state.docs.map((entry) => (entry.id === id ? { ...entry, treeDirty: dirty } : entry)) };
    }),

  markSaved: (id) => set((state) => ({ docs: state.docs.map((doc) => (doc.id === id ? { ...doc, savedText: doc.text } : doc)) })),

  setMode: (mode) => set((state) => (state.mode === mode ? state : { mode })),
  setSecondMode: (mode) => set((state) => (state.secondMode === mode ? state : { secondMode: mode })),
  setSplit: (split) => set({ split }),
  setSplitRatio: (ratio) => set({ splitRatio: Math.max(0.2, Math.min(0.8, ratio)) }),
  togglePanel: (panel) => set((state) => ({ panel: state.panel === panel ? null : panel })),
  setPanel: (panel) => set({ panel }),
  setDialog: (dialog) => set({ dialog }),
  setPaletteOpen: (open) => set({ paletteOpen: open }),
  setBusy: (busy) => set({ busy }),
  requestSearch: () => set((state) => ({ searchRequest: state.searchRequest + 1 })),
  requestGoTo: (docId, line, column) => set({ goToRequest: { docId, line, column } }),
  clearGoTo: () => set({ goToRequest: null }),
  setSchema: (patch) => set((state) => ({ schema: { ...state.schema, ...patch } })),
  openStringEditor: (payload) => set({ stringEditor: payload }),
  closeStringEditor: () => set({ stringEditor: null }),
  setAnalysisTarget: (target) => set({ analysisTarget: target }),
}));

export const getActiveDoc = (): Doc | null => {
  const state = useAppStore.getState();
  return state.docs.find((doc) => doc.id === state.activeId) ?? null;
};
