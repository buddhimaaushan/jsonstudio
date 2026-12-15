import { afterEach, describe, expect, it } from 'vitest';
import {
  DocumentHistory,
  applyTextChanges,
  dropDocHistory,
  getDocHistory,
  setHistoryDocumentTextProvider,
  type PersistedHistory,
  type TextChange,
} from './docHistory';
import { useAppStore } from '../store/app';
import { createTreeDocHistory, dropDoc, getModel, getParsedText, markSynced, setParsed } from './registry';
import { registerEditor } from './editorRegistry';
import { parseJson } from '../lib/json/parse';
import { stringifySync } from '../lib/json/format';
import { TreeModel } from './TreeModel';

function insertAt(position: number, text: string): { forward: TextChange[]; backward: TextChange[] } {
  return {
    forward: [{ from: position, to: position, insert: text }],
    backward: [{ from: position, to: position + text.length, insert: '' }],
  };
}

describe('applyTextChanges', () => {
  it('applies multiple splices relative to the same base text', () => {
    const text = 'hello world';
    expect(applyTextChanges(text, [{ from: 0, to: 5, insert: 'HI' }, { from: 6, to: 11, insert: 'there' }])).toBe('HI there');
    expect(applyTextChanges(text, [])).toBe(text);
  });
});

describe('DocumentHistory', () => {
  it('undoes and redoes entries in order and clears redo on new work', () => {
    const history = new DocumentHistory();
    const log: string[] = [];
    history.record({ label: 'A', origin: 'tree', undo: () => log.push('-A'), redo: () => log.push('+A') });
    history.record({ label: 'B', origin: 'tree', undo: () => log.push('-B'), redo: () => log.push('+B') });
    expect(history.snapshot).toMatchObject({ canUndo: true, canRedo: false, undoLabel: 'B', redoLabel: null });
    expect(history.undo()).toBe('B');
    expect(history.undo()).toBe('A');
    expect(history.undo()).toBeNull();
    expect(history.snapshot).toMatchObject({ canUndo: false, canRedo: true, undoLabel: null, redoLabel: 'A' });
    expect(history.redo()).toBe('A');
    expect(history.redo()).toBe('B');
    history.undo();
    history.record({ label: 'C', origin: 'command', undo: () => log.push('-C'), redo: () => log.push('+C') });
    expect(history.snapshot.canRedo).toBe(false);
    expect(log).toEqual(['-B', '-A', '+A', '+B', '-B']);
  });

  it('merges rapid typing transactions and applies inverse changes in reverse order', () => {
    const history = new DocumentHistory();
    const applied: TextChange[][][] = [];
    const apply = (groups: TextChange[][]) => applied.push(groups);
    history.recordTextChange('Edit text', insertAt(0, 'a').forward, insertAt(0, 'a').backward, true, apply);
    history.recordTextChange('Edit text', insertAt(1, 'b').forward, insertAt(1, 'b').backward, true, apply);
    history.recordTextChange('Edit text', insertAt(2, 'c').forward, insertAt(2, 'c').backward, true, apply);
    expect(history.snapshot.undoLabel).toBe('Edit text');
    // All three keystrokes are one undo step: inverse groups in reverse (c, b, a).
    history.undo();
    expect(applied).toHaveLength(1);
    expect(applied[0].map((group) => group[0].insert)).toEqual(['', '', '']);
    expect(applied[0].map((group) => group[0].from)).toEqual([2, 1, 0]);
    // Redo replays forward groups in original order.
    history.redo();
    expect(applied[1].map((group) => group[0].insert)).toEqual(['a', 'b', 'c']);
    expect(applied[1].map((group) => group[0].from)).toEqual([0, 1, 2]);
    expect(history.snapshot.canUndo).toBe(true);
    expect(history.snapshot.canRedo).toBe(false);
  });

  it('keeps non-adjacent or multi-character edits as separate undo steps', () => {
    const history = new DocumentHistory();
    const applied: string[][] = [];
    const apply = (groups: TextChange[][]) => applied.push(groups.map((group) => group[0].insert));
    history.recordTextChange('Edit text', insertAt(0, 'a').forward, insertAt(0, 'a').backward, true, apply);
    history.recordTextChange('Edit text', insertAt(1, 'PASTE').forward, insertAt(1, 'PASTE').backward, false, apply);
    expect(history.undoLabel).toBe('Edit text');
    history.undo();
    history.undo();
    expect(applied).toEqual([[''], ['']]);
    history.redo();
    history.redo();
    expect(applied).toEqual([[''], [''], ['a'], ['PASTE']]);
  });

  it('ignores history writes triggered while applying an undo step', () => {
    const history = new DocumentHistory();
    let recorded = 0;
    history.record({
      label: 'A',
      origin: 'tree',
      undo: () => {
        history.record({ label: 'nested', origin: 'tree', undo: () => {}, redo: () => {} });
        recorded++;
      },
      redo: () => recorded++,
    });
    history.undo();
    expect(recorded).toBe(1);
    expect(history.snapshot.redoLabel).toBe('A');
    expect(history.redo()).toBe('A');
  });

  it('groups typing only when the edit continues at the caret', () => {
    const history = new DocumentHistory();
    const applied: string[][] = [];
    const apply = (groups: TextChange[][]) => applied.push(groups.map((group) => group[0].insert));
    // Insert at 0, then insert far away at 5 within the same time window: separate steps.
    history.recordTextChange('Edit text', insertAt(0, 'a').forward, insertAt(0, 'a').backward, true, apply);
    history.recordTextChange('Edit text', insertAt(5, 'b').forward, insertAt(5, 'b').backward, true, apply);
    expect(history.undoLabel).toBe('Edit text');
    history.undo(); // only 'b'
    expect(applied).toEqual([['']]);
    history.undo(); // then 'a'
    expect(applied).toEqual([[''], ['']]);
    history.redo();
    history.redo();
    expect(applied).toEqual([[''], [''], ['a'], ['b']]);
  });

  it('groups backspaces and forward deletes at the caret', () => {
    const history = new DocumentHistory();
    const applied: TextChange[][][] = [];
    const apply = (groups: TextChange[][]) => applied.push(groups);
    // "abcd": backspace d, backspace c (adjacent), then insert 'x' at caret.
    const backspaceD = { forward: [{ from: 3, to: 4, insert: '' }], backward: [{ from: 3, to: 3, insert: 'd' }] };
    const backspaceC = { forward: [{ from: 2, to: 3, insert: '' }], backward: [{ from: 2, to: 2, insert: 'c' }] };
    const typeX = { forward: [{ from: 2, to: 2, insert: 'x' }], backward: [{ from: 2, to: 3, insert: '' }] };
    history.recordTextChange('Edit text', backspaceD.forward, backspaceD.backward, true, apply);
    history.recordTextChange('Edit text', backspaceC.forward, backspaceC.backward, true, apply);
    history.recordTextChange('Edit text', typeX.forward, typeX.backward, true, apply);
    expect(history.undoLabel).toBe('Edit text');
    history.undo();
    expect(applied).toHaveLength(1);
    // Undo replays all three inverse groups in reverse order as one step.
    expect(applied[0].map((group) => group[0])).toEqual([typeX.backward[0], backspaceC.backward[0], backspaceD.backward[0]]);
    expect(history.canUndo).toBe(false);

    // Forward deletes at the caret group too.
    const history2 = new DocumentHistory();
    const deleted: TextChange[][][] = [];
    const apply2 = (groups: TextChange[][]) => deleted.push(groups);
    const delA = { forward: [{ from: 0, to: 1, insert: '' }], backward: [{ from: 0, to: 0, insert: 'a' }] };
    const delB = { forward: [{ from: 0, to: 1, insert: '' }], backward: [{ from: 0, to: 0, insert: 'b' }] };
    history2.recordTextChange('Edit text', delA.forward, delA.backward, true, apply2);
    history2.recordTextChange('Edit text', delB.forward, delB.backward, true, apply2);
    history2.undo();
    expect(deleted).toHaveLength(1);
    expect(deleted[0]).toHaveLength(2);
    expect(history2.canUndo).toBe(false);
  });

  it('prunes entries of old detached tree models once the retention budget is exceeded', () => {
    const history = new DocumentHistory(undefined, 100);
    const log: string[] = [];
    const model0 = { name: 'm0' };
    const model1 = { name: 'm1' };
    const entry = (label: string, retain?: object) => ({
      label,
      origin: 'tree' as const,
      retain,
      undo: () => log.push(`-${label}`),
      redo: () => log.push(`+${label}`),
    });
    history.record(entry('E0', model0));
    history.record({ label: 'C0', origin: 'code', undo: () => log.push('-C0'), redo: () => log.push('+C0') });
    history.noteDetachedModel(model0, 80);
    // Within budget: E0 and C0 remain undoable.
    expect(history.undoLabel).toBe('C0');

    history.record(entry('E1', model1));
    history.record({ label: 'C1', origin: 'code', undo: () => log.push('-C1'), redo: () => log.push('+C1') });
    // 80 + 80 > 100: the older detached model (model0) is pruned. Its entries are
    // removed up to and including E0; newer entries (C0, E1, C1) operate on the state
    // after E0 and therefore remain valid.
    history.noteDetachedModel(model1, 80);
    expect(history.undoLabel).toBe('C1');
    history.undo();
    history.undo();
    history.undo();
    expect(log).toEqual(['-C1', '-E1', '-C0']);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(true);
  });

  it('drops redo entries that depend on a pruned detached model', () => {
    const history = new DocumentHistory(undefined, 100);
    const model0 = { name: 'm0' };
    const model1 = { name: 'm1' };
    history.record({ label: 'E0', origin: 'tree', retain: model0, undo: () => {}, redo: () => {} });
    history.undo(); // E0 moves to the redo stack
    expect(history.canRedo).toBe(true);
    history.noteDetachedModel(model0, 80); // retained (most recent)
    history.noteDetachedModel(model1, 80); // newer detached model pushes model0 over budget
    expect(history.canRedo).toBe(false);
    expect(history.canUndo).toBe(false);
  });
});

describe('persisted snapshot history', () => {
  function withProvider(initial: string) {
    const texts = new Map<string, string>([['snap-doc', initial]]);
    setHistoryDocumentTextProvider((docId) => texts.get(docId) ?? null);
    const history = new DocumentHistory(undefined, undefined, 'snap-doc');
    return { texts, history };
  }

  it('mirrors code edits (including grouped typing) and exports serializable states', () => {
    const { texts, history } = withProvider('abcd');
    try {
      const type = (position: number, text: string) => {
        const change = insertAt(position, text);
        history.recordTextChange('Edit text', change.forward, change.backward, true, () => {});
        texts.set('snap-doc', applyTextChanges(texts.get('snap-doc')!, change.forward));
      };
      type(1, 'X'); // aXbcd
      type(2, 'Y'); // aXYbcd (grouped into the same entry)
      expect(history.undoLabel).toBe('Edit text');
      let payload = history.exportSnapshots(1000);
      expect(payload).not.toBeNull();
      expect(payload!.states).toEqual(['abcd', 'aXYbcd']);
      expect(payload!.cursor).toBe(1);
      expect(payload!.entries).toEqual([{ label: 'Edit text', origin: 'code' }]);

      // A non-typing replacement starts a new entry.
      const replace = insertAt(0, 'Z');
      history.recordTextChange('Replace', replace.forward, replace.backward, false, () => {});
      texts.set('snap-doc', 'ZaXYbcd');
      payload = history.exportSnapshots(1000)!;
      expect(payload.states).toEqual(['abcd', 'aXYbcd', 'ZaXYbcd']);
      expect(payload.cursor).toBe(2);
      expect(payload.entries.map((entry) => entry.label)).toEqual(['Edit text', 'Replace']);

      // Undo/redo moves the persisted cursor.
      history.undo();
      expect(history.exportSnapshots(1000)!.cursor).toBe(1);
      history.undo();
      expect(history.exportSnapshots(1000)!.cursor).toBe(0);
      history.redo();
      expect(history.exportSnapshots(1000)!.cursor).toBe(1);
      expect(history.revision).toBeGreaterThan(4);
    } finally {
      setHistoryDocumentTextProvider(null);
    }
  });

  it('restores snapshot entries that apply stored states on undo and redo', () => {
    const payload: PersistedHistory = {
      version: 1,
      states: ['one', 'two', 'three'],
      cursor: 2,
      entries: [
        { label: 'First', origin: 'code' },
        { label: 'Second', origin: 'tree' },
      ],
    };
    const applied: string[] = [];
    const history = new DocumentHistory();
    expect(history.restoreSnapshots(payload, (text) => applied.push(text))).toBe(true);
    expect(history.snapshot).toMatchObject({ canUndo: true, canRedo: false, undoLabel: 'Second' });
    expect(history.undo()).toBe('Second');
    expect(applied).toEqual(['two']);
    expect(history.undo()).toBe('First');
    expect(applied).toEqual(['two', 'one']);
    expect(history.undo()).toBeNull();
    expect(history.snapshot).toMatchObject({ canUndo: false, canRedo: true, redoLabel: 'First' });
    expect(history.redo()).toBe('First');
    expect(history.redo()).toBe('Second');
    expect(applied).toEqual(['two', 'one', 'two', 'three']);
    expect(history.redo()).toBeNull();
  });

  it('rejects malformed or mismatched persisted payloads', () => {
    const history = new DocumentHistory();
    const apply = () => {};
    expect(history.restoreSnapshots({ version: 2, states: ['a'], cursor: 0, entries: [] } as never, apply)).toBe(false);
    expect(history.restoreSnapshots({ version: 1, states: ['a', 'b'], cursor: 5, entries: [{ label: 'x', origin: 'code' }] }, apply)).toBe(false);
    expect(history.restoreSnapshots({ version: 1, states: ['a'], cursor: 0, entries: [{ label: 'x', origin: 'code' }] }, apply)).toBe(false);
    expect(history.restoreSnapshots({ version: 1, states: ['a'], cursor: 0, entries: [] }, apply)).toBe(true);
    expect(history.snapshot).toMatchObject({ canUndo: false, canRedo: false });
  });

  it('trims exported snapshots to the storage budget while keeping the current state', () => {
    const texts = new Map<string, string>([['snap-doc', 'aaaa']]);
    setHistoryDocumentTextProvider((docId) => texts.get(docId) ?? null);
    try {
      const history = new DocumentHistory(undefined, undefined, 'snap-doc');
      for (const [label, next] of [['A', 'bbbb'], ['B', 'cccc'], ['C', 'dddd']] as const) {
        const change = { forward: [{ from: 0, to: texts.get('snap-doc')!.length, insert: next }], backward: [{ from: 0, to: next.length, insert: texts.get('snap-doc')! }] };
        history.recordTextChange(label, change.forward, change.backward, false, () => {});
        texts.set('snap-doc', next);
      }
      // States: aaaa, bbbb, cccc, dddd (cursor 3). Budget 8 chars -> drop one oldest state (4 chars) -> 3 states (12) still > 8 -> drop again -> 2 states (8): bbbb, dddd? Wait dropping oldest twice gives states [cccc, dddd] cursor 1.
      let payload = history.exportSnapshots(8);
      expect(payload).not.toBeNull();
      expect(payload!.states.reduce((sum, state) => sum + state.length, 0)).toBeLessThanOrEqual(8);
      expect(payload!.states).toEqual(['cccc', 'dddd']);
      expect(payload!.cursor).toBe(1);
      expect(payload!.entries.map((entry) => entry.label)).toEqual(['C']);
      // After undo the current state is 'cccc' (index 2); trimming two oldest states moves the
      // cursor to 0 and keeps 'dddd' as a redo state. A budget below the current state's length
      // cannot keep any entry.
      history.undo();
      payload = history.exportSnapshots(8);
      expect(payload!.states).toEqual(['cccc', 'dddd']);
      expect(payload!.cursor).toBe(0);
      expect(payload!.entries.map((entry) => entry.label)).toEqual(['C']);
      expect(history.exportSnapshots(4)).toBeNull();
    } finally {
      setHistoryDocumentTextProvider(null);
    }
  });

  it('trims the oldest undo depth when the in-memory snapshot budget is exceeded', () => {
    const texts = new Map<string, string>([['snap-doc', 'aaaa']]);
    setHistoryDocumentTextProvider((docId) => texts.get(docId) ?? null);
    try {
      const history = new DocumentHistory(undefined, undefined, 'snap-doc', { maxChars: 100, memoryChars: 10 });
      const append = (label: string, next: string) => {
        const from = texts.get('snap-doc')!;
        history.record({
          label,
          origin: 'tree',
          snapshot: next,
          undo: () => {},
          redo: () => {},
        });
        texts.set('snap-doc', next);
        void from;
      };
      append('A', 'bbbb'); // states aaaa, bbbb (8 chars)
      append('B', 'cccc'); // 12 chars > 10 -> drop oldest state + oldest entry
      expect(history.undoLabel).toBe('B');
      const payload = history.exportSnapshots(1000)!;
      expect(payload.states).toEqual(['bbbb', 'cccc']);
      expect(payload.cursor).toBe(1);
      expect(payload.entries.map((entry) => entry.label)).toEqual(['B']);
      expect(history.undo()).toBe('B');
      expect(history.undo()).toBeNull();
    } finally {
      setHistoryDocumentTextProvider(null);
    }
  });

  it('resets the mirror when an operation has no snapshot and re-seeds at the next one', () => {
    const texts = new Map<string, string>([['snap-doc', 'base']]);
    setHistoryDocumentTextProvider((docId) => texts.get(docId) ?? null);
    try {
      const history = new DocumentHistory(undefined, undefined, 'snap-doc');
      history.record({ label: 'Snap A', origin: 'tree', snapshot: 'A', undo: () => {}, redo: () => {} });
      expect(history.tracksSnapshots).toBe(true);
      history.record({ label: 'No snapshot', origin: 'tree', undo: () => {}, redo: () => {} });
      expect(history.tracksSnapshots).toBe(false);
      expect(history.exportSnapshots(1000)).toBeNull();
      texts.set('snap-doc', 'current');
      history.record({ label: 'Snap B', origin: 'tree', snapshot: 'B', undo: () => {}, redo: () => {} });
      expect(history.tracksSnapshots).toBe(true);
      const payload = history.exportSnapshots(1000)!;
      expect(payload.states).toEqual(['current', 'B']);
      expect(payload.entries.map((entry) => entry.label)).toEqual(['Snap B']);
    } finally {
      setHistoryDocumentTextProvider(null);
    }
  });

  it('drops the mirror when undoing past the tracked snapshot range', () => {
    const texts = new Map<string, string>([['snap-doc', 'start']]);
    setHistoryDocumentTextProvider((docId) => texts.get(docId) ?? null);
    try {
      const history = new DocumentHistory(undefined, undefined, 'snap-doc');
      history.record({ label: 'Early', origin: 'tree', undo: () => {}, redo: () => {} }); // no snapshot -> mirror off
      texts.set('snap-doc', 'later');
      history.record({ label: 'Tracked', origin: 'tree', snapshot: 'end', undo: () => {}, redo: () => {} });
      expect(history.tracksSnapshots).toBe(true);
      expect(history.undo()).toBe('Tracked');
      expect(history.tracksSnapshots).toBe(true);
      expect(history.undo()).toBe('Early');
      expect(history.tracksSnapshots).toBe(false);
    } finally {
      setHistoryDocumentTextProvider(null);
    }
  });
});

describe('unified document history (tree + code)', () => {
  const created: string[] = [];

  function makeDoc(text: string): string {
    const id = useAppStore.getState().createDoc({ text, name: 'test.json', source: { kind: 'blank' } });
    created.push(id);
    const parsed = parseJson(text);
    if (parsed.ok) setParsed(id, text, parsed.value);
    useAppStore.getState().setParse(id, parsed.ok ? { status: 'valid' } : { status: 'error', error: parsed.error });
    return id;
  }

  function storeText(id: string): string {
    return useAppStore.getState().docs.find((doc) => doc.id === id)!.text;
  }

  /** Mimics CodeEditor's fallback text applier when no editor is mounted. */
  function textApplier(id: string) {
    return (groups: TextChange[][]) => {
      let text = storeText(id);
      for (const group of groups) text = applyTextChanges(text, group);
      useAppStore.getState().setText(id, text);
      const parsed = parseJson(text);
      if (parsed.ok) {
        setParsed(id, text, parsed.value);
        useAppStore.getState().setParse(id, { status: 'valid' });
      }
    };
  }

  afterEach(() => {
    for (const id of created.splice(0)) {
      dropDoc(id);
      dropDocHistory(id);
      useAppStore.getState().closeDoc(id);
    }
  });

  it('undoes a tree edit from the code side, including its text effect, and redoes it', () => {
    const id = makeDoc('{"a":1,"b":2}');
    const model = getModel(id)!;
    model.remove([model.getNodeAt(['b'])!]);
    expect(model.value).toEqual({ a: 1 });

    // Sync to code (what switching to Code does).
    const synced = stringifySync(model.value, { indent: 2 });
    markSynced(id, synced);
    useAppStore.getState().setText(id, synced);
    useAppStore.getState().setTreeDirty(id, false);

    // A mounted code editor (CodeMirror registers an EditorApi while visible).
    const unregister = registerEditor(id, {
      focus: () => {},
      applyChanges: () => {},
      syncText: () => {},
      setLocked: () => {},
      replaceText: () => {},
      goTo: () => {},
      getText: () => storeText(id),
      flush: () => {},
    });

    const history = getDocHistory(id);
    expect(history.snapshot.undoLabel).toBe('Delete');
    expect(history.undo()).toBe('Delete');

    // Tree state and document text are both restored.
    const restored = useAppStore.getState().docs.find((doc) => doc.id === id)!;
    expect(restored.text).toBe('{\n  "a": 1,\n  "b": 2\n}');
    expect(restored.treeDirty).toBe(false);
    expect(getModel(id)!.value).toEqual({ a: 1, b: 2 });

    expect(history.redo()).toBe('Delete');
    expect(storeText(id)).toBe('{\n  "a": 1\n}');
    expect(getModel(id)!.value).toEqual({ a: 1 });
    unregister();
  });

  it('undoes a code edit from the tree side and keeps chronological order across origins', () => {
    const id = makeDoc('{"a":1}');
    const history = getDocHistory(id);
    const apply = textApplier(id);

    // 1. Code edit: "1" -> "1.5" (the editor applies the transaction, then records it)
    const first = insertAt(6, '.5');
    apply([first.forward]);
    history.recordTextChange('Edit text', first.forward, first.backward, false, apply);
    expect(storeText(id)).toBe('{"a":1.5}');

    // 2. Tree edit on the freshly parsed model (delete property "a").
    const model = getModel(id)!;
    model.remove([model.getNodeAt(['a'])!]);
    expect(model.value).toEqual({});

    // Undo removes the tree edit first, then the code edit.
    expect(history.undo()).toBe('Delete');
    expect(storeText(id)).toBe('{"a":1.5}');
    expect(getModel(id)!.value).toEqual({ a: 1.5 });

    expect(history.undo()).toBe('Edit text');
    expect(storeText(id)).toBe('{"a":1}');
    expect(getModel(id)!.value).toEqual({ a: 1 });

    // Redo code edit, then tree edit.
    expect(history.redo()).toBe('Edit text');
    expect(storeText(id)).toBe('{"a":1.5}');
    expect(history.redo()).toBe('Delete');
    expect(getModel(id)!.value).toEqual({});
  });

  it('adopts the original tree model when undoing a tree edit after code edits in between', () => {
    const id = makeDoc('{"a":1,"b":2}');
    const history = getDocHistory(id);
    const apply = textApplier(id);
    const model = getModel(id)!;
    // Tree edit: delete "b".
    model.remove([model.getNodeAt(['b'])!]);
    expect(model.value).toEqual({ a: 1 });

    // Switch to code (sync text), then make a code edit that re-parses and drops the model from the registry.
    const synced = stringifySync(model.value, { indent: 2 });
    markSynced(id, synced);
    useAppStore.getState().setText(id, synced);
    useAppStore.getState().setTreeDirty(id, false);
    const editPos = synced.indexOf('1');
    const codeEdit = insertAt(editPos + 1, '0');
    apply([codeEdit.forward]);
    history.recordTextChange('Edit text', codeEdit.forward, codeEdit.backward, false, apply);
    const parsedAfterEdit = parseJson(storeText(id));
    expect(parsedAfterEdit.ok).toBe(true);
    if (parsedAfterEdit.ok) setParsed(id, storeText(id), parsedAfterEdit.value);
    expect(getParsedText(id)).toBe('{\n  "a": 10\n}');
    expect(getModel(id)).not.toBe(model);

    // Undo code edit, then undo the tree edit: the original model is re-adopted and serialized.
    expect(history.undo()).toBe('Edit text');
    expect(storeText(id)).toBe(synced);
    expect(history.undo()).toBe('Delete');
    expect(storeText(id)).toBe('{\n  "a": 1,\n  "b": 2\n}');
    expect(getModel(id)).toBe(model);
    expect(getModel(id)!.value).toEqual({ a: 1, b: 2 });
  });

  it('keeps tree history isolated per document', () => {
    const first = makeDoc('{"a":1}');
    const second = makeDoc('{"x":[1,2]}');
    const modelA = getModel(first)!;
    const modelB = getModel(second)!;
    modelA.setValue(modelA.getNodeAt(['a'])!, 2);
    modelB.setValue(modelB.getNodeAt(['x'])!, [9]);
    expect(getDocHistory(first).undoLabel).toBe('Edit value');
    expect(getDocHistory(second).undoLabel).toBe('Edit value');
    getDocHistory(first).undo();
    expect(getModel(first)!.value).toEqual({ a: 1 });
    expect(getModel(second)!.value).toEqual({ x: [9] });
  });
});

describe('TreeModel with the document history controller', () => {
  it('supports undo/redo through the injected controller', () => {
    const docHistory = new DocumentHistory();
    const history = createTreeDocHistory('test-doc', docHistory);
    const model = new TreeModel({ a: 1 }, { history });
    history.bind(model);
    model.setValue(model.getNodeAt(['a'])!, 5);
    expect(model.value).toEqual({ a: 5 });
    expect(docHistory.snapshot.undoLabel).toBe('Edit value');
    docHistory.undo();
    expect(model.value).toEqual({ a: 1 });
    docHistory.redo();
    expect(model.value).toEqual({ a: 5 });
  });
});
