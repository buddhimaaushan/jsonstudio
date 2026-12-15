import { describe, expect, it } from 'vitest';
import { TreeModel, isNode } from './TreeModel';
import { parseJson } from '../lib/json/parse';
import { searchIter } from '../lib/json/search';
import { stringifySync } from '../lib/json/format';
import { statsIter } from '../lib/json/stats';

function drain<T>(iterator: Generator<void, T, void>): T {
  let step = iterator.next();
  while (!step.done) step = iterator.next();
  return step.value;
}

const keysOf = (model: TreeModel) =>
  model.rows.filter(isNode).map((row) => `${'  '.repeat(row.depth)}${row.key ?? 'root'}`);

describe('TreeModel', () => {
  it('expands and collapses with correct rows', () => {
    const value = { a: 1, b: { c: [1, 2, 3], d: 'x' }, e: null };
    const model = new TreeModel(value);
    // the root is expanded one level by default
    expect(keysOf(model)).toEqual(['root', '  a', '  b', '  e']);
    model.collapse(model.root);
    expect(keysOf(model)).toEqual(['root']);
    model.expand(model.root);
    expect(keysOf(model)).toEqual(['root', '  a', '  b', '  e']);
    const b = model.getNodeAt(['b'])!;
    model.expand(b);
    expect(keysOf(model)).toEqual(['root', '  a', '  b', '    c', '    d', '  e']);
    const c = model.getNodeAt(['b', 'c'])!;
    model.expand(c);
    expect(keysOf(model)).toEqual(['root', '  a', '  b', '    c', '      0', '      1', '      2', '    d', '  e']);
    model.collapse(b);
    expect(keysOf(model)).toEqual(['root', '  a', '  b', '  e']);
    expect(model.root.subtreeRows).toBe(4);
    model.expand(b);
    // the expansion of `c` was remembered, so it comes back expanded
    expect(keysOf(model)).toHaveLength(9);
    expect(model.root.subtreeRows).toBe(9);
  });

  it('paginates huge arrays and shows more on demand', () => {
    const model = new TreeModel({ list: Array.from({ length: 1000 }, (_, i) => i) }, { pageSize: 100 });
    model.expand(model.root);
    const list = model.getNodeAt(['list'])!;
    expect(model.getChild(list, 999).value).toBe(999);
    model.expand(list);
    expect(model.rowCount).toBe(1 + 1 + 100 + 1); // root, list, 100 items, "more" row
    expect(model.rows[model.rowCount - 1]).toMatchObject({ kind: 'more' });
    model.showMore(list, 150);
    expect(model.rowCount).toBe(1 + 1 + 250 + 1);
    model.showMore(list, 'all');
    expect(model.rowCount).toBe(1 + 1 + 1000);
    model.collapse(list);
    expect(model.rowCount).toBe(2);
    model.expand(list);
    expect(model.rowCount).toBe(1002);
  });

  it('inserts, removes, renames and undoes', () => {
    const model = new TreeModel({ a: 1, list: [1, 2, 3] });
    model.expand(model.root);
    const list = model.getNodeAt(['list'])!;
    model.expand(list);
    const inserted = model.insert(list, 1, 99)!;
    expect(model.value).toEqual({ a: 1, list: [1, 99, 2, 3] });
    expect(keysOf(model)).toEqual(['root', '  a', '  list', '    0', '    1', '    2', '    3']);
    expect(model.getChild(list, 2).value).toBe(2);
    expect(model.getChild(list, 2).key).toBe(2);

    expect(model.renameKey(model.getNodeAt(['a'])!, 'renamed')).toBe(true);
    expect(model.value).toEqual({ renamed: 1, list: [1, 99, 2, 3] });
    expect(model.renameKey(model.getNodeAt(['list'])!, 'renamed')).toBe(false);

    model.remove([inserted]);
    expect(model.value).toEqual({ renamed: 1, list: [1, 2, 3] });

    expect(model.history.undo()).toBe('Delete');
    expect(model.value).toEqual({ renamed: 1, list: [1, 99, 2, 3] });
    expect(model.getChild(list, 2).value).toBe(2);
    model.history.undo();
    expect(model.value).toEqual({ a: 1, list: [1, 99, 2, 3] });
    model.history.redo();
    expect(model.value).toEqual({ renamed: 1, list: [1, 99, 2, 3] });
    model.history.redo();
    expect(model.value).toEqual({ renamed: 1, list: [1, 2, 3] });
    expect(model.rowCount).toBe(6);
  });

  it('moves nodes across parents and keeps keys unique', () => {
    const model = new TreeModel({ a: { x: 1 }, b: { y: 2 } });
    model.expand(model.root);
    const a = model.getNodeAt(['a'])!;
    const b = model.getNodeAt(['b'])!;
    const x = model.getNodeAt(['a', 'x'])!;
    model.expand(a);
    model.expand(b);
    expect(model.move(x, b, 1)).toBe(true);
    expect(model.value).toEqual({ a: {}, b: { y: 2, x: 1 } });
    expect(model.getNodeAt(['b', 'x'])!.value).toBe(1);
    model.history.undo();
    expect(model.value).toEqual({ a: { x: 1 }, b: { y: 2 } });
    expect(model.getNodeAt(['a', 'x'])!.value).toBe(1);
    // moving a container into itself is refused
    expect(model.move(a, a, 0)).toBe(false);
    expect(model.move(a, model.getNodeAt(['a', 'x'])!, 0)).toBe(false);
  });

  it('moves array items and restores order on undo', () => {
    const model = new TreeModel([0, 1, 2, 3, 4]);
    model.expand(model.root);
    const one = model.getNodeAt([1])!;
    expect(model.move(one, model.root, 4)).toBe(true);
    expect(model.value).toEqual([0, 2, 3, 1, 4]);
    expect(model.getNodeAt([3])!.value).toBe(1);
    model.history.undo();
    expect(model.value).toEqual([0, 1, 2, 3, 4]);
    expect(model.getNodeAt([1])!.value).toBe(1);
    const four = model.getNodeAt([4])!;
    model.move(four, model.root, 0);
    expect(model.value).toEqual([4, 0, 1, 2, 3]);
  });

  it('sets values and changes types', () => {
    const model = new TreeModel({ a: [1, 2], b: 'x' });
    model.expand(model.root);
    const a = model.getNodeAt(['a'])!;
    model.expand(a);
    expect(model.rowCount).toBe(5);
    model.setValue(a, { deep: { deeper: [1] } });
    // the node stays expanded, its old children are gone
    expect(model.rowCount).toBe(4);
    expect(keysOf(model)).toEqual(['root', '  a', '    deep', '  b']);
    expect(model.value).toEqual({ a: { deep: { deeper: [1] } }, b: 'x' });
    model.history.undo();
    expect(model.value).toEqual({ a: [1, 2], b: 'x' });
    expect(model.rowCount).toBe(5);
    model.setValue(model.getNodeAt(['b'])!, 42);
    expect(model.value).toEqual({ a: [1, 2], b: 42 });
  });

  it('sorts children with undo', () => {
    const model = new TreeModel({ b: 2, a: 1, c: [10, 9, 100] });
    model.expand(model.root);
    model.sort(model.root, 'key', 'asc');
    expect(Object.keys(model.value as object)).toEqual(['a', 'b', 'c']);
    const c = model.getNodeAt(['c'])!;
    model.expand(c);
    model.sort(c, 'value', 'desc', false);
    expect(model.value).toEqual({ a: 1, b: 2, c: [100, 10, 9] });
    model.history.undo();
    expect(model.value).toEqual({ a: 1, b: 2, c: [10, 9, 100] });
    model.history.undo();
    expect(Object.keys(model.value as object)).toEqual(['b', 'a', 'c']);
  });

  it('replaces the root while preserving expansion by path', () => {
    const model = new TreeModel({ a: { b: { c: 1 } } });
    model.expand(model.root);
    model.expand(model.getNodeAt(['a'])!);
    model.expand(model.getNodeAt(['a', 'b'])!);
    model.replaceRoot({ a: { b: { c: 2 }, z: 3 }, n: [1] });
    expect(keysOf(model)).toEqual(['root', '  a', '    b', '      c', '    z', '  n']);
    expect(model.getNodeAt(['a', 'b', 'c'])!.value).toBe(2);
  });

  it('handles deep nesting without overflowing the stack', () => {
    let value: unknown = 1;
    for (let i = 0; i < 20000; i++) value = [value];
    const model = new TreeModel(value as never);
    expect(() => model.expandAll(50000)).not.toThrow();
    expect(model.rowCount).toBeGreaterThan(20000);
    expect(() => stringifySync(model.value, { indent: 0 })).not.toThrow();
    expect(stringifySync([[[1]]], { indent: 2 })).toBe('[\n  [\n    [\n      1\n    ]\n  ]\n]');
    expect(() => drain(statsIter(model.value, 1))).not.toThrow();
    const parsed = parseJson('{"a":['.repeat(5000) + '1' + ']}'.repeat(5000));
    expect(parsed.ok).toBe(true);
  });

  it('searches with filter paths in document order', () => {
    const value = { users: [{ name: 'Ada', age: 36 }, { name: 'Grace', age: 45 }, { name: 'Alan', age: 41 }], total: 3 };
    const result = drain(searchIter(value, { query: 'a', regex: false, caseSensitive: false, scope: 'values' }, 1000));
    expect(result.matches.map((m) => m.path.join('.'))).toEqual(['users.0.name', 'users.1.name', 'users.2.name']);
    expect(result.included.map((p) => p.join('.'))).toEqual([
      '',
      'users',
      'users.0',
      'users.0.name',
      'users.1',
      'users.1.name',
      'users.2',
      'users.2.name',
    ]);
  });

  it('handles huge arrays quickly', () => {
    const big = Array.from({ length: 200000 }, (_, i) => ({ id: i, name: `item ${i}` }));
    const start = performance.now();
    const model = new TreeModel(big, { pageSize: 100 });
    model.expand(model.root);
    const elapsed = performance.now() - start;
    expect(model.rowCount).toBe(102); // root + 100 items + "show more"
    expect(elapsed).toBeLessThan(1000);
    model.showMore(model.root, 100000);
    expect(model.rowCount).toBe(100102);
  });
});
