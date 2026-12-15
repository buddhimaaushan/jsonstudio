import { describe, expect, it } from 'vitest';
import { parseJson, locateSyntaxError, lineColFromPosition, positionFromLineCol } from './parse';
import { stringifySync } from './format';
import { searchIter } from './search';
import { textTools } from './tools';
import { detectFormat, exportTo, importFrom } from './convert';
import { runQuery } from './query';

function drain<T>(iterator: Generator<void, T, void>): T {
  let step = iterator.next();
  while (!step.done) step = iterator.next();
  return step.value;
}

describe('parse', () => {
  it('parses valid JSON', () => {
    expect(parseJson('{"a":[1,2]}')).toEqual({ ok: true, value: { a: [1, 2] } });
  });

  it('preserves integers beyond Number.MAX_SAFE_INTEGER', () => {
    const result = parseJson('{"id": 12345678901234567890, "safe": 42}');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(typeof (result.value as { id: unknown }).id).toBe('bigint');
    expect(String((result.value as { id: unknown }).id)).toBe('12345678901234567890');
    expect((result.value as { safe: number }).safe).toBe(42);
    expect(stringifySync(result.value, { indent: 0 })).toBe('{"id":12345678901234567890,"safe":42}');
  });

  it('preserves big integers together with duplicate keys', () => {
    const result = parseJson('{"id": 12345678901234567890, "id": 12345678901234567899}');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(typeof (result.value as { id: unknown }).id).toBe('bigint');
    expect(String((result.value as { id: unknown }).id)).toBe('12345678901234567899');
    expect(result.duplicates).toEqual([['id']]);
    expect(stringifySync(result.value, { indent: 0 })).toBe('{"id":12345678901234567899}');
  });

  it('detects duplicate object keys with paths', () => {
    const result = parseJson('{"a":1,"a":2,"b":{"c":1,"c":2},"list":[{"x":1,"x":2}]}');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.duplicates).toEqual([['a'], ['b', 'c'], ['list', 0, 'x']]);
  });

  it('ignores braces and quotes inside strings when scanning keys', () => {
    const result = parseJson('{"a":"{\\"a\\":1}","a":"\\\\"}');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.duplicates).toEqual([['a']]);
  });

  it('reports a precise line and column', () => {
    const result = parseJson('{\n  "a": 1,\n  "b": ,\n}');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.line).toBe(3);
    expect(result.error.column).toBe(8);
    expect(result.error.message).not.toMatch(/position/i);
  });

  it('normalises positions and lines', () => {
    const text = 'a\nbc\ndef';
    expect(lineColFromPosition(text, 0)).toEqual({ line: 1, column: 1 });
    expect(lineColFromPosition(text, 4)).toEqual({ line: 2, column: 3 });
    expect(positionFromLineCol(text, 3, 1)).toBe(5);
    expect(locateSyntaxError('{"a": tru}')).toBe(6);
    expect(locateSyntaxError('{"a": 1')).toBe(7);
    expect(locateSyntaxError('')).toBe(0);
    expect(locateSyntaxError('{"a": 1}')).toBe(8);
  });
});

describe('format', () => {
  it('pretty prints and minifies', () => {
    expect(stringifySync({ a: [1, 2] }, { indent: 2 })).toBe('{\n  "a": [\n    1,\n    2\n  ]\n}');
    expect(stringifySync({ a: [1, 2] }, { indent: 0 })).toBe('{"a":[1,2]}');
    expect(stringifySync({ a: 1, b: 2 }, { indent: 2, sortKeys: 'desc' })).toBe('{\n  "b": 2,\n  "a": 1\n}');
  });

  it('escapes unicode when asked', () => {
    expect(stringifySync({ s: 'héllo' }, { indent: 0, escapeUnicode: true })).toBe('{"s":"h\\u00e9llo"}');
    expect(stringifySync({ s: 'héllo' }, { indent: 0 })).toBe('{"s":"héllo"}');
  });

  it('writes big integers without scientific notation', () => {
    expect(stringifySync({ id: 12345678901234567890n, small: 1n }, { indent: 2 })).toBe('{\n  "id": 12345678901234567890,\n  "small": 1\n}');
    expect(stringifySync([9007199254740993n], { indent: 0, sortKeys: 'asc' })).toBe('[9007199254740993]');
  });

  it('never overflows the stack on deep data', () => {
    let value: unknown = 0;
    for (let i = 0; i < 50000; i++) value = [value];
    const text = stringifySync(value, { indent: 0 });
    expect(text.length).toBe(100001);
  });
});

describe('search', () => {
  const value = { name: 'Ada', nested: { name: 'Grace' }, list: ['ada', 'Bob'], count: 3 };
  const options = { query: 'ada', regex: false, caseSensitive: false, scope: 'all' as const };

  it('finds keys and values in document order', () => {
    const result = drain(searchIter(value, options, 100));
    expect(result.matches.map((match) => match.path.join('.'))).toEqual(['name', 'list.0']);
    expect(result.included.map((path) => path.join('.'))).toEqual(['', 'name', 'list', 'list.0']);
  });

  it('supports scopes, case sensitivity and regular expressions', () => {
    expect(drain(searchIter(value, { ...options, scope: 'keys' }, 100)).matches.map((m) => m.path.join('.'))).toEqual([]);
    expect(drain(searchIter(value, { ...options, caseSensitive: true }, 100)).matches.length).toBe(1);
    expect(drain(searchIter(value, { query: 'name', regex: false, caseSensitive: false, scope: 'keys' }, 100)).matches.map((m) => m.path.join('.'))).toEqual(['name', 'nested.name']);
    expect(drain(searchIter(value, { query: '^a', regex: true, caseSensitive: false, scope: 'values' }, 100)).matches.map((m) => m.path.join('.'))).toEqual(['name', 'list.0']);
    expect(drain(searchIter(value, { query: '(', regex: true, caseSensitive: false, scope: 'all' }, 100)).matches).toEqual([]);
  });

  it('stops at the result limit', () => {
    const result = drain(searchIter(value, options, 1));
    expect(result.matches).toHaveLength(1);
    expect(result.truncated).toBe(true);
  });
});

describe('text tools', () => {
  const run = (id: string, text: string) => textTools.find((tool) => tool.id === id)!.run(text, 2);

  it('escapes and unescapes JSON strings', () => {
    const escaped = run('escapeString', 'line\n"quoted"');
    expect(escaped).toBe('"line\\n\\"quoted\\""');
    expect(run('unescapeString', escaped)).toBe('line\n"quoted"');
  });

  it('encodes and decodes base64 and URLs', () => {
    const base64 = run('base64Encode', 'héllo ✓');
    expect(run('base64Decode', base64)).toBe('héllo ✓');
    expect(run('urlDecode', run('urlEncode', 'a b&c'))).toBe('a b&c');
  });

  it('sorts keys and escapes unicode', () => {
    expect(run('sortKeys', '{"b":1,"a":2}')).toBe('{\n  "a": 2,\n  "b": 1\n}');
    expect(run('escapeUnicode', '{"é":1}')).toContain('\\u00e9');
  });
});

describe('converters', () => {
  const value = { name: 'studio', tags: ['a', 'b'], nested: { ok: true, count: 2 } };

  it('round trips YAML', async () => {
    const yaml = await exportTo(value, 'yaml');
    expect(yaml).toContain('name: studio');
    expect(await importFrom(yaml, 'yaml')).toEqual(value);
  });

  it('round trips TOML', async () => {
    const toml = await exportTo(value, 'toml');
    expect(await importFrom(toml, 'toml')).toEqual(value);
  });

  it('round trips XML', async () => {
    const xml = await exportTo(value, 'xml');
    expect(xml).toContain('<root>');
    expect(await importFrom(xml, 'xml')).toEqual(value);
  });

  it('round trips CSV and TSV', async () => {
    const rows = [{ id: 1, name: 'Ada, "L"', active: true }, { id: 2, name: 'Grace', active: false }];
    const csv = await exportTo(rows, 'csv');
    expect(csv.split('\n')[0]).toBe('id,name,active');
    const back = (await importFrom(csv, 'csv')) as Array<Record<string, unknown>>;
    expect(back[0]).toEqual({ id: 1, name: 'Ada, "L"', active: true });
    expect(await importFrom(await exportTo(rows, 'tsv'), 'tsv')).toEqual(back);
  });

  it('round trips query strings', async () => {
    const query = await exportTo({ a: '1', b: 'two words' }, 'query');
    expect(await importFrom(query, 'query')).toEqual({ a: 1, b: 'two words' });
  });

  it('converts parser-specific values (dates, infinities) to plain JSON', async () => {
    const toml = (await importFrom('when = 1979-05-27T07:32:00Z\ncount = 2', 'toml')) as Record<string, unknown>;
    expect(typeof toml.when).toBe('string');
    expect(toml.count).toBe(2);
    const json5 = (await importFrom('{ a: Infinity, b: NaN, c: 1 }', 'json5')) as Record<string, unknown>;
    expect(json5.a).toBeNull();
    expect(json5.b).toBeNull();
    // Nothing in the result should serialize lossily.
    expect(JSON.parse(JSON.stringify(json5))).toEqual(json5);
  });

  it('detects formats', () => {
    expect(detectFormat('a: 1\nb: 2')).toBe('yaml');
    expect(detectFormat('<root><a>1</a></root>')).toBe('xml');
    expect(detectFormat('{"a":1}')).toBe('json');
    expect(detectFormat('data', 'x.yaml')).toBe('yaml');
    expect(detectFormat('a=1&b=2')).toBe('query');
  });
});

describe('queries', () => {
  const value = { store: { book: [{ title: 'A', price: 5 }, { title: 'B', price: 15 }] } };

  it('runs JSONPath and returns paths', async () => {
    const result = await runQuery(value, 'jsonpath', '$.store.book[?(@.price < 10)].title');
    expect(result.values).toEqual(['A']);
    expect(result.paths).toEqual([['store', 'book', 0, 'title']]);
  });

  it('runs JMESPath', async () => {
    const result = await runQuery(value, 'jmespath', 'store.book[*].title');
    expect(result.values).toEqual(['A', 'B']);
  });

  it('runs JavaScript', async () => {
    const result = await runQuery(value, 'javascript', 'json.store.book.map(b => b.price)');
    expect(result.values).toEqual([5, 15]);
  });
});
