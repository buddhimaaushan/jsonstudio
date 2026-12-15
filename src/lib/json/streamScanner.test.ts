import { describe, expect, it } from 'vitest';
import { JsonScanError, StreamingJsonScanner, type StreamScanStats } from './streamScanner';

function scan(text: string, chunkSize = 7): StreamScanStats {
  const scanner = new StreamingJsonScanner();
  const bytes = new TextEncoder().encode(text);
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    scanner.write(bytes.subarray(offset, offset + chunkSize));
  }
  return scanner.end();
}

const validDocs: Array<[string, string]> = [
  ['object', '{"a":1,"b":true,"c":null,"d":"x","e":[1,2,3],"f":{"g":-1.5e+10,"h":false}}'],
  ['array', '[1,"two",{"three":3},[4,[5]],null,true]'],
  ['primitives at root', '  123  '],
  ['unicode and escapes', '{"héllo":"wörld \\u00e9 \\n \\" \\\\ ✓ 🚀","b":2}'],
  ['empty containers', '{"a":{},"b":[],"c":[{},[]]}'],
  ['big integers', '{"id":12345678901234567890,"n":9007199254740993}'],
  ['newlines', '{\n\t"a" : [\n 1 , 2\n]\r\n}'],
  ['deep nesting', '['.repeat(200) + '1' + ']'.repeat(200)],
];

describe('StreamingJsonScanner', () => {
  const expected: Record<string, Omit<StreamScanStats, 'bytes' | 'duplicateKeys' | 'duplicateOffsets' | 'duplicateSamples' | 'duplicateCheckLimited'>> = {
    object: { nodes: 12, objects: 2, arrays: 1, strings: 1, numbers: 5, booleans: 2, nulls: 1, keys: 8, maxDepth: 2 },
    array: { nodes: 11, objects: 1, arrays: 3, strings: 1, numbers: 4, booleans: 1, nulls: 1, keys: 1, maxDepth: 3 },
    'primitives at root': { nodes: 1, objects: 0, arrays: 0, strings: 0, numbers: 1, booleans: 0, nulls: 0, keys: 0, maxDepth: 0 },
    'unicode and escapes': { nodes: 3, objects: 1, arrays: 0, strings: 1, numbers: 1, booleans: 0, nulls: 0, keys: 2, maxDepth: 1 },
    'empty containers': { nodes: 6, objects: 3, arrays: 3, strings: 0, numbers: 0, booleans: 0, nulls: 0, keys: 3, maxDepth: 3 },
    'big integers': { nodes: 3, objects: 1, arrays: 0, strings: 0, numbers: 2, booleans: 0, nulls: 0, keys: 2, maxDepth: 1 },
    newlines: { nodes: 4, objects: 1, arrays: 1, strings: 0, numbers: 2, booleans: 0, nulls: 0, keys: 1, maxDepth: 2 },
    'deep nesting': { nodes: 201, objects: 0, arrays: 200, strings: 0, numbers: 1, booleans: 0, nulls: 0, keys: 0, maxDepth: 200 },
  };

  for (const [name, text] of validDocs) {
    it(`scans ${name} across arbitrary chunk boundaries`, () => {
      for (const chunkSize of [1, 3, 7, 64, 100000]) {
        const stats = scan(text, chunkSize);
        const { bytes: _bytes, duplicateKeys, duplicateOffsets, duplicateSamples, duplicateCheckLimited, ...rest } = stats;
        expect(rest).toEqual(expected[name]);
        expect(duplicateKeys).toBe(0);
        expect(duplicateOffsets).toEqual([]);
        expect(duplicateSamples).toEqual([]);
        expect(duplicateCheckLimited).toBe(false);
        expect(stats.bytes).toBe(new TextEncoder().encode(text).length);
      }
    });
  }

  const invalidDocs: Array<[string, string]> = [
    ['empty', ''],
    ['whitespace only', '   '],
    ['trailing comma object', '{"a":1,}'],
    ['trailing comma array', '[1,]'],
    ['missing value', '{"a":}'],
    ['missing colon', '{"a" 1}'],
    ['unquoted key', '{a:1}'],
    ['leading zero', '{"a":01}'],
    ['bare minus', '{"a":-}'],
    ['bad exponent', '{"a":1e+}'],
    ['unterminated string', '{"a":"x}'],
    ['unterminated escape', '{"a":"x\\'],
    ['short unicode escape', '{"a":"\\u12"}'],
    ['bad escape', '{"a":"\\q"}'],
    ['raw newline in string', '{"a":"x\ny"}'],
    ['unterminated array', '[1,2'],
    ['extra closing', '{"a":1}}'],
    ['trailing content', '{"a":1} x'],
    ['bad literal', '{"a":tru}'],
    ['single quotes', "{'a':1}"],
  ];

  for (const [name, text] of invalidDocs) {
    it(`rejects ${name}`, () => {
      expect(() => scan(text)).toThrow(JsonScanError);
    });
  }

  it('detects duplicate keys across chunks', () => {
    const text = '{"a":1,"a":2,"b":{"x":1,"x":2,"a":3},"list":[{"k":1,"k":2}]}';
    const stats = scan(text, 3);
    expect(stats.duplicateKeys).toBe(3);
    expect(stats.duplicateOffsets).toHaveLength(3);
    expect(stats.duplicateCheckLimited).toBe(false);
    // First duplicate key starts at byte 7: {"a":1,"
    expect(stats.duplicateOffsets[0]).toBe(7);
  });

  it('does not confuse keys of different objects', () => {
    const stats = scan('{"a":1,"b":{"a":2},"c":{"a":3}}');
    expect(stats.duplicateKeys).toBe(0);
  });

  it('reports duplicate key paths, keys and offsets', () => {
    const text = '{"a":1,"a":2,"b":{"x":1,"x":2},"list":[{"k":1,"k":2}],"héllo":1,"héllo":2,"weird\\n":3,"weird\\n":4}';
    const stats = scan(text, 5);
    expect(stats.duplicateKeys).toBe(5);
    expect(stats.duplicateOffsets).toHaveLength(5);
    expect(stats.duplicateSamples.map((sample) => sample.path)).toEqual([
      '$.a',
      '$.b.x',
      '$.list[0].k',
      '$["héllo"]',
      '$["weird\\n"]',
    ]);
    expect(stats.duplicateSamples.map((sample) => sample.key)).toEqual(['a', 'x', 'k', 'héllo', 'weird\n']);
    expect(stats.duplicateSamples.map((sample) => sample.offset)).toEqual(stats.duplicateOffsets);
    // Byte offsets jump over multi-byte characters (héllo is 6 bytes in UTF-8).
    expect(stats.duplicateSamples[0].offset).toBe(7);
    expect(stats.duplicateSamples[3].offset).toBeGreaterThan(stats.duplicateSamples[2].offset + 10);
  });

  it('reports paths of duplicates inside root arrays and nested arrays', () => {
    const stats = scan('[[{"k":1,"k":2}],[1,{"x":0,"x":1}]]');
    expect(stats.duplicateSamples.map((sample) => sample.path)).toEqual(['$[0][0].k', '$[1][1].x']);
  });

  it('keeps sample lists aligned when more duplicates than the sample cap exist', () => {
    const parts: string[] = ['{'];
    for (let index = 0; index < 12; index++) parts.push(`${index === 0 ? '' : ','}"d":${index}`);
    parts.push('}');
    const stats = scan(parts.join(''));
    expect(stats.duplicateKeys).toBe(11);
    expect(stats.duplicateSamples).toHaveLength(8);
    expect(stats.duplicateOffsets).toHaveLength(8);
    expect(stats.duplicateSamples.every((sample) => sample.path === '$.d')).toBe(true);
  });

  it('caps duplicate checking for pathologically large objects', () => {
    const parts: string[] = ['{'];
    const count = 100_001;
    for (let i = 0; i < count; i++) parts.push(`${i === 0 ? '' : ','}"k${i}":1`);
    parts.push(',"k0":2}');
    const stats = scan(parts.join(''), 65536);
    expect(stats.duplicateCheckLimited).toBe(true);
    expect(stats.duplicateKeys).toBe(0);
  });

  it('matches keys by exact raw bytes (unicode and escapes across chunks)', () => {
    const text = '{"héllo":1,"héllo":2,"x\\n":3,"x\\n":4,"🚀":5,"🚀":6}';
    const stats = scan(text, 1);
    expect(stats.duplicateKeys).toBe(3);
    expect(stats.duplicateCheckLimited).toBe(false);
  });

  it('does not merge escaped equivalent keys (documented raw-byte behaviour)', () => {
    const stats = scan('{"a":1,"\\u0061":2}');
    expect(stats.duplicateKeys).toBe(0);
    expect(stats.duplicateCheckLimited).toBe(false);
  });

  it('caps duplicate checking by total key bytes for giant keys', () => {
    const giant = 'x'.repeat(150_000);
    const parts: string[] = ['{'];
    for (let i = 0; i < 30; i++) parts.push(`${i === 0 ? '' : ','}"k${i}${giant}":1`);
    // A repeat of the first key after tracking stopped is not counted.
    parts.push(`,"k0${giant}":2}`);
    const stats = scan(parts.join(''), 1 << 20);
    expect(stats.keys).toBe(31);
    expect(stats.duplicateCheckLimited).toBe(true);
    expect(stats.duplicateKeys).toBe(0);
  });
});
