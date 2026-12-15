import { describe, expect, it } from 'vitest';
import { TreeModel } from './TreeModel';
import type { JsonObject } from '../lib/json/types';

describe('audit: object property ordering and removals', () => {
  it('removes the correct object property from the child cache', () => {
    const model = new TreeModel({ a: 1, b: 2, c: 3, d: 4 });
    const b = model.getNodeAt(['b'])!;
    const d = model.getNodeAt(['d'])!;
    model.remove([b]);
    expect(model.value).toEqual({ a: 1, c: 3, d: 4 });
    expect(model.root.childCount).toBe(3);
    expect(model.getChild(model.root, 0).key).toBe('a');
    expect(model.getChild(model.root, 1).key).toBe('c');
    expect(model.getChild(model.root, 1).value).toBe(3);
    expect(model.getChild(model.root, 2).key).toBe('d');
    model.remove([d]);
    expect(model.value).toEqual({ a: 1, c: 3 });
    expect(model.getChild(model.root, 1).key).toBe('c');
  });

  it('restores object property order on undo', () => {
    const model = new TreeModel({ a: 1, b: 2, c: 3 });
    model.remove([model.getNodeAt(['b'])!]);
    expect(model.value).toEqual({ a: 1, c: 3 });
    model.history.undo();
    expect(model.value).toEqual({ a: 1, b: 2, c: 3 });
    expect(Object.keys(model.value as JsonObject)).toEqual(['a', 'b', 'c']);
    expect(model.getChild(model.root, 1).key).toBe('b');
  });

  it('duplicates an object property right after the original', () => {
    const model = new TreeModel({ a: 1, b: 2, c: 3 });
    const b = model.getNodeAt(['b'])!;
    model.duplicate([b]);
    expect(Object.keys(model.value as JsonObject)).toEqual(['a', 'b', 'b2', 'c']);
    expect(model.getChild(model.root, 2).key).toBe('b2');
    expect(model.getChild(model.root, 3).key).toBe('c');
  });

  it('moves object properties to the requested index', () => {
    const model = new TreeModel({ a: 1, b: 2, c: 3 });
    const a = model.getNodeAt(['a'])!;
    expect(model.move(a, model.root, 3)).toBe(true);
    expect(Object.keys(model.value as JsonObject)).toEqual(['b', 'c', 'a']);
    model.history.undo();
    expect(Object.keys(model.value as JsonObject)).toEqual(['a', 'b', 'c']);
    expect(model.getChild(model.root, 0).key).toBe('a');
  });

  it('persists an explicit reordering and undoes it', () => {
    const model = new TreeModel([{ n: 'c' }, { n: 'a' }, { n: 'b' }]);
    const before = model.value;
    expect(model.reorder(model.root, [1, 2, 0])).toBe(true);
    expect((model.value as Array<{ n: string }>).map((item) => item.n)).toEqual(['a', 'b', 'c']);
    model.history.undo();
    expect(model.value).toEqual(before);
    expect(model.reorder(model.root, [0, 1])).toBe(false);
  });
});
