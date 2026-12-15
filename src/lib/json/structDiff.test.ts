import { describe, expect, it } from 'vitest';
import { deepEqual, diffJson, formatPath, previewValue } from './structDiff';

describe('structural JSON diff', () => {
  it('ignores object key order', () => {
    const left = { a: 1, b: { c: [1, 2, 3], d: 'x' } };
    const right = { b: { d: 'x', c: [1, 2, 3] }, a: 1 };
    const result = diffJson(left, right);
    expect(result.rows).toEqual([]);
    expect(result.added + result.removed + result.changed + result.moved).toBe(0);
    expect(deepEqual(left, right)).toBe(true);
  });

  it('compares numbers semantically', () => {
    const result = diffJson(JSON.parse('{"n": 1.0, "m": 100}'), JSON.parse('{"n": 1, "m": 1e2}'));
    expect(result.rows).toEqual([]);
  });

  it('reports added, removed and changed values with paths', () => {
    const result = diffJson(
      { name: 'Ada', age: 36, tags: ['a', 'b'], address: { city: 'Berlin', zip: '10115' } },
      { name: 'Ada Lovelace', tags: ['a', 'b', 'c'], address: { city: 'Berlin', country: 'DE' }, active: true },
    );
    expect(result.changed).toBe(1);
    expect(result.added).toBe(3);
    expect(result.removed).toBe(2);
    const text = result.rows.map((row) => row.text).join('\n');
    expect(text).toContain('~ $.name: "Ada" → "Ada Lovelace"');
    expect(text).toContain('+ $.active: true');
    expect(text).toContain('- $.age: 36');
    expect(text).toContain('+ $.address.country: "DE"');
    expect(text).toContain('- $.address.zip: "10115"');
    expect(text).toContain('+ $.tags[2]: "c"');
  });

  it('detects moved values across paths and array positions', () => {
    const left = { user: { name: 'Ada' }, meta: { role: 'admin' }, list: ['x', 'y'] };
    const right = { profile: { name: 'Ada' }, meta: { role: 'admin' }, list: ['y', 'x'] };
    const result = diffJson(left, right);
    const moved = result.rows.filter((row) => row.kind === 'move');
    // `user.name` reappears under `profile.name`.
    expect(moved.some((row) => row.path === '$.profile.name' && row.from === '$.user.name')).toBe(true);
    // One of the two swapped array items is reported as moved.
    expect(moved.some((row) => row.path.startsWith('$.list[') && row.from?.startsWith('$.list['))).toBe(true);
    expect(result.rows.some((row) => row.kind === 'remove')).toBe(false);
    expect(result.moved).toBe(moved.length);
  });

  it('detects a moved value that ends up inside a newly added container', () => {
    const result = diffJson({ normal: 12.5, price: 10 }, { extra: { normal: 12.5 }, note: 'hi', price: 10 });
    expect(result.added).toBe(1);
    expect(result.moved).toBe(1);
    expect(result.removed).toBe(0);
    expect(result.rows.map((row) => row.text)).toEqual([
      '⇄ $.extra.normal: moved from $.normal · 12.5',
      '+ $.note: "hi"',
    ]);
  });

  it('aligns array insertions and removals with LCS', () => {
    const added = diffJson({ list: ['a', 'b', 'c'] }, { list: ['a', 'x', 'b', 'c'] });
    expect(added.rows.map((row) => row.text)).toEqual(['+ $.list[1]: "x"']);
    const removed = diffJson({ list: ['a', 'b', 'c'] }, { list: ['a', 'c'] });
    expect(removed.rows.map((row) => row.text)).toEqual(['- $.list[1]: "b"']);
  });

  it('falls back to index comparison for very large arrays', () => {
    const left = { rows: Array.from({ length: 600 }, (_, index) => index) };
    const right = { rows: Array.from({ length: 600 }, (_, index) => (index === 500 ? -1 : index)) };
    const result = diffJson(left, right);
    expect(result.rows).toEqual([{ kind: 'change', path: '$.rows[500]', text: '~ $.rows[500]: 500 → -1' }]);
  });

  it('expands small added containers but summarizes large ones', () => {
    const small = diffJson({}, { user: { name: 'Ada', tags: ['a', 'b'] }, empty: {} });
    expect(small.added).toBe(4);
    expect(small.rows.map((row) => row.text)).toEqual([
      '+ $.empty: {}',
      '+ $.user.name: "Ada"',
      '+ $.user.tags[0]: "a"',
      '+ $.user.tags[1]: "b"',
    ]);
    const large = diffJson({}, { items: Array.from({ length: 30 }, (_, index) => index), empty: {} });
    expect(large.added).toBe(2);
    expect(large.rows[0].text).toBe('+ $.empty: {}');
    expect(large.rows[1].text.startsWith('+ $.items: [0,1,2,3,4,5,6,7,8,9,10')).toBe(true);
    expect(large.rows[1].text.endsWith('…')).toBe(true);
    expect(large.rows[1].text.length).toBeLessThan(110);
  });

  it('treats type changes as changes', () => {
    const result = diffJson({ value: [1, 2] }, { value: { a: 1 } });
    expect(result.changed).toBe(1);
    expect(result.rows[0]).toMatchObject({ kind: 'change', path: '$.value' });
  });

  it('handles bigint values without collisions', () => {
    const big = 123456789012345678901234567890n;
    expect(deepEqual({ id: big }, { id: big })).toBe(true);
    expect(deepEqual({ id: big }, { id: 123456789012345678901234567891n })).toBe(false);
    expect(deepEqual(big, 123456789012345678901234567890n + 1n)).toBe(false);
    expect(deepEqual(big, 1)).toBe(false);
    expect(previewValue(big)).toBe('123456789012345678901234567890');
    const result = diffJson({ id: big }, { id: BigInt(1) });
    expect(result.rows[0].text).toBe('~ $.id: 123456789012345678901234567890 → 1');
  });

  it('formats paths for unusual keys', () => {
    expect(formatPath(['users', 0, 'first-name', 'weird key'])).toBe('$.users[0]["first-name"]["weird key"]');
  });

  it('truncates long previews', () => {
    const preview = previewValue('x'.repeat(500), 20);
    expect(preview.length).toBe(20);
    expect(preview.endsWith('…')).toBe(true);
  });

  it('caps the number of rows and flags truncation', () => {
    const left = {};
    const right: Record<string, number> = {};
    for (let index = 0; index < 100; index++) right[`k${index}`] = index;
    const result = diffJson(left, right, { maxRows: 10 });
    expect(result.rows.length).toBe(10);
    expect(result.truncated).toBe(true);
  });
});
