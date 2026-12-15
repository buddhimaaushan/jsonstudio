import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('sonner', () => ({
  toast: { message: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

import { useAppStore } from '../store/app';
import { registerEditor } from './editorRegistry';
import { dropDocHistory, getDocHistory } from './docHistory';
import {
  dropDoc,
  forgetDocumentState,
  formatOptionsFor,
  getModel,
  getValue,
  setDocumentFormatStyle,
  setParsed,
} from './registry';
import { applyFormat, replaceDocumentText } from '../commands';
import { parseJson } from '../lib/json/parse';
import { stringifySync } from '../lib/json/format';

// parseDocument() awaits requestAnimationFrame; provide a timer-based fallback in Node.
if (typeof globalThis.requestAnimationFrame !== 'function') {
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 0) as unknown as number) as typeof requestAnimationFrame;
}

function makeDoc(text: string): string {
  const id = useAppStore.getState().createDoc({ text, name: 'registry-test.json', source: { kind: 'blank' } });
  const parsed = parseJson(text);
  if (parsed.ok) setParsed(id, text, parsed.value);
  useAppStore.getState().setParse(id, parsed.ok ? { status: 'valid' } : { status: 'error', error: parsed.error });
  return id;
}

function storeText(id: string): string {
  const doc = useAppStore.getState().docs.find((entry) => entry.id === id);
  return doc?.text ?? '';
}

function isDirty(id: string): boolean {
  return !!useAppStore.getState().docs.find((entry) => entry.id === id)?.treeDirty;
}

function installFakeEditor(id: string) {
  const calls = {
    synced: [] as string[],
    locks: [] as boolean[],
    replaced: [] as { text: string; label: string | undefined }[],
    applied: [] as unknown[],
  };
  const unregister = registerEditor(id, {
    focus: () => {},
    applyChanges: (groups) => {
      calls.applied.push(groups);
    },
    syncText: (text) => {
      calls.synced.push(text);
    },
    setLocked: (locked) => {
      calls.locks.push(locked);
    },
    replaceText: (text, label) => {
      calls.replaced.push({ text, label });
    },
    goTo: () => {},
    getText: () => storeText(id),
    flush: () => {},
  });
  return { calls, unregister };
}

const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

describe('tree → code sync & document format style', () => {
  const created: string[] = [];

  afterEach(() => {
    for (const id of created.splice(0)) {
      dropDoc(id);
      dropDocHistory(id);
      forgetDocumentState(id);
      useAppStore.getState().closeDoc(id);
    }
    useAppStore.setState({ mode: 'code', activeId: null, split: false });
  });

  function track(id: string): string {
    created.push(id);
    return id;
  }

  it('mirrors a tree edit into a mounted code editor immediately so split view never diverges', () => {
    const id = track(makeDoc('{"a":1,"b":[1,2]}'));
    useAppStore.getState().setMode('tree');
    const model = getModel(id)!;
    const fake = installFakeEditor(id);

    model.setValue(model.getNodeAt(['a'])!, 5);
    const expected = stringifySync(model.value, { indent: 2 });
    expect(fake.calls.synced).toEqual([expected]);
    expect(storeText(id)).toBe(expected);
    expect(isDirty(id)).toBe(false);
    // The same model is kept live (no detach/re-parse cycle).
    expect(getModel(id)).toBe(model);

    // A code edit afterwards is relative to the synced text, so undoing it and then
    // the tree edit gives both views the same history as before.
    const history = getDocHistory(id);
    expect(history.undoLabel).toBe('Edit value');
    fake.unregister();
  });

  it('keeps tree edits lazy (no serialization) when no code editor is mounted', () => {
    const id = track(makeDoc('{"a":1}'));
    useAppStore.getState().setMode('tree');
    const model = getModel(id)!;
    model.setValue(model.getNodeAt(['a'])!, 2);
    // Text stays stale until the view switch/download serializes the dirty model.
    expect(storeText(id)).toBe('{"a":1}');
    expect(model.value).toEqual({ a:2 });
  });

  it('reuses the explicit format style (minify / sort keys) when re-serializing after tree edits and undo', () => {
    const id = track(makeDoc('{"a":1,"b":2}'));
    useAppStore.getState().setMode('tree');
    setDocumentFormatStyle(id, { indent: 0, sortKeys: 'desc' });
    expect(formatOptionsFor(id)).toMatchObject({ indent: 0, sortKeys: 'desc' });
    const model = getModel(id)!;
    const fake = installFakeEditor(id);

    model.setValue(model.getNodeAt(['a'])!, 5);
    expect(fake.calls.synced.at(-1)).toBe('{"b":2,"a":5}');
    expect(storeText(id)).toBe('{"b":2,"a":5}');

    // Undo from the code side re-serializes with the same style.
    getDocHistory(id).undo();
    expect(fake.calls.synced.at(-1)).toBe('{"b":2,"a":1}');
    expect(storeText(id)).toBe('{"b":2,"a":1}');

    // Resetting the style falls back to the current settings (indent 2, no sorting).
    setDocumentFormatStyle(id, {});
    model.setValue(model.getNodeAt(['a'])!, 7);
    expect(fake.calls.synced.at(-1)).toBe('{\n  "a": 7,\n  "b": 2\n}');
    fake.unregister();
  });

  it('records format actions from the code view with a descriptive history label', async () => {
    const id = track(makeDoc('{"b":2,"a":1}'));
    useAppStore.getState().setMode('code');
    useAppStore.getState().setActive(id);
    const fake = installFakeEditor(id);
    await applyFormat({ sortKeys: 'asc' });
    expect(fake.calls.replaced).toEqual([{ text: '{\n  "a": 1,\n  "b": 2\n}', label: 'Sort keys' }]);
    expect(formatOptionsFor(id).sortKeys).toBe('asc');
    fake.unregister();
  });

  it('records whole-text replacements from visual views as undoable labelled entries', async () => {
    const id = track(makeDoc('{"a":1}'));
    useAppStore.getState().setMode('tree');
    replaceDocumentText(id, '{"a":2,"b":3}', 'Repair document');
    expect(getDocHistory(id).undoLabel).toBe('Repair document');
    await wait();
    expect(getValue(id)).toEqual({ a: 2, b: 3 });
    expect(storeText(id)).toBe('{"a":2,"b":3}');

    const history = getDocHistory(id);
    expect(history.undo()).toBe('Repair document');
    await wait();
    expect(storeText(id)).toBe('{"a":1}');
    expect(getValue(id)).toEqual({ a: 1 });

    expect(history.redo()).toBe('Repair document');
    await wait();
    expect(storeText(id)).toBe('{"a":2,"b":3}');
    expect(getValue(id)).toEqual({ a: 2, b: 3 });
  });

  it('keeps older history when a whole-text replacement is recorded from a visual view', async () => {
    const id = track(makeDoc('{"a":1}'));
    useAppStore.getState().setMode('tree');
    const model = getModel(id)!;
    model.setValue(model.getNodeAt(['a'])!, 10);
    const history = getDocHistory(id);
    expect(history.undoLabel).toBe('Edit value');
    replaceDocumentText(id, '{"x":9}', 'Tool');
    await wait();
    expect(history.undoLabel).toBe('Tool');
    // Undo the tool (text reverts to the pre-tool text), then undo the tree edit:
    // the original model is re-adopted, its edit undone and its value serialized.
    history.undo();
    await wait();
    expect(storeText(id)).toBe('{"a":1}');
    history.undo();
    expect(storeText(id)).toBe('{\n  "a": 1\n}');
    const restored = getModel(id)!;
    expect(restored.value).toEqual({ a: 1 });
  });

  it('records formatting of unsaved tree edits as an undoable step without losing the model history', async () => {
    const id = track(makeDoc('{"a":1,"b":2}'));
    useAppStore.getState().setMode('tree');
    useAppStore.getState().setActive(id);
    const model = getModel(id)!;
    model.setValue(model.getNodeAt(['b'])!, 9);
    useAppStore.getState().setTreeDirty(id, true);
    const history = getDocHistory(id);
    expect(history.undoLabel).toBe('Edit value');

    await applyFormat({ minify: true });
    expect(history.undoLabel).toBe('Minify document');
    expect(storeText(id)).toBe('{"a":1,"b":9}');
    expect(formatOptionsFor(id).indent).toBe(0); // minified
    await wait();

    // Undo format: text returns to the pre-format serialization with the previous style.
    history.undo();
    await wait();
    expect(storeText(id)).toBe('{\n  "a": 1,\n  "b": 9\n}');
    expect(formatOptionsFor(id).indent).toBe(2);
    expect(getModel(id)).toBe(model);

    // Redo format, then undo both the format and the tree edit underneath it.
    history.redo();
    await wait();
    expect(storeText(id)).toBe('{"a":1,"b":9}');
    expect(formatOptionsFor(id).indent).toBe(0);
    history.undo();
    await wait();
    history.undo();
    expect(history.canUndo).toBe(false);
    expect(getModel(id)!.value).toEqual({ a: 1, b: 2 });
    expect(storeText(id)).toBe('{\n  "a": 1,\n  "b": 9\n}');
  });
});
