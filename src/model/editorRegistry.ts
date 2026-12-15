import type { EditorState } from '@codemirror/state';
import { useEditorMeta } from '../store/editorMeta';
import type { TextChange } from './docHistory';

export interface EditorApi {
  focus: () => void;
  /**
   * Apply text change groups (each group is one transaction with coordinates relative
   * to the document state just before it) without recording new undo entries.
   */
  applyChanges: (groups: TextChange[][]) => void;
  /** Mirror external document text (e.g. a tree edit synced into the code pane). Not recorded as an edit. */
  syncText: (text: string) => void;
  /** Temporarily make the editor read-only while a background sync is pending. */
  setLocked: (locked: boolean) => void;
  /** Replace the whole text as a normal, undoable edit with the given history label. */
  replaceText: (text: string, label?: string) => void;
  goTo: (line: number, column: number) => void;
  getText: () => string;
  /** Push any pending debounced edits into the store immediately. */
  flush: () => void;
}

/** Live code editors (CodeMirror) per document. */
const editors = new Map<string, EditorApi>();
/** Preserved CodeMirror state (selection, native undo history) per document while the editor is unmounted. */
const editorStates = new Map<string, EditorState>();

export function registerEditor(docId: string, api: EditorApi): () => void {
  editors.set(docId, api);
  return () => {
    if (editors.get(docId) === api) editors.delete(docId);
  };
}

export function getEditor(docId: string): EditorApi | undefined {
  return editors.get(docId);
}

/** Immediately commit pending (debounced) code editor edits to the store. */
export function flushEditor(docId: string): void {
  editors.get(docId)?.flush();
}

export function getSavedEditorState(docId: string): EditorState | undefined {
  return editorStates.get(docId);
}

export function saveEditorState(docId: string, state: EditorState): void {
  editorStates.set(docId, state);
}

export function forgetEditorState(docId: string): void {
  editorStates.delete(docId);
  useEditorMeta.getState().removeCursor(docId);
}
