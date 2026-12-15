import { create } from 'zustand';

export interface CursorInfo {
  line: number;
  column: number;
  length: number;
}

interface EditorMetaState {
  cursors: Record<string, CursorInfo | undefined>;
  setCursor: (docId: string, info: CursorInfo) => void;
  removeCursor: (docId: string) => void;
}

/** Tiny store for per-editor cursor positions – keeps keystrokes from re-rendering the whole app. */
export const useEditorMeta = create<EditorMetaState>()((set) => ({
  cursors: {},
  setCursor: (docId, info) =>
    set((state) => {
      const previous = state.cursors[docId];
      if (previous && previous.line === info.line && previous.column === info.column && previous.length === info.length) return state;
      return { cursors: { ...state.cursors, [docId]: info } };
    }),
  removeCursor: (docId) => set((state) => {
    const next = { ...state.cursors };
    delete next[docId];
    return { cursors: next };
  }),
}));
