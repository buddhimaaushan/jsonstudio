import { describe, expect, it } from 'vitest';
import {
  RawNumber,
  canonicalDecimal,
  compareDecimalText,
  compareNumericValues,
  containsRawNumber,
  isJsonNumberText,
  isRawNumber,
  needsLosslessNumbers,
  numericText,
  numericValuesEqual,
  parseNumberToken,
  toNativeNumbers,
} from './rawNumber';
import { parseJson } from './parse';
import { stringifyAsync, stringifySync } from './format';
import { deepClone, getType, isContainer, previewValue, safeStringify } from './types';
import { diffJson, deepEqual } from './structDiff';
import { searchIter } from './search';
import { statsIter } from './stats';
import { TreeModel } from '../../model/TreeModel';
import { parseNumericText } from '../numbers';

function parseOk(text: string) {
  const result = parseJson(text);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

describe('lossless decimals (RawNumber)', () => {
  it('keeps decimals that cannot round-trip as raw numbers and preserves them on output', () => {
    const text = '{"pi": 3.141592653589793238462643383279, "tiny": 1.234567890123456789e-5, "normal": 12.5}';
    const value = parseOk(text) as Record<string, unknown>;
    expect(isRawNumber(value.pi)).toBe(true);
    expect(isRawNumber(value.tiny)).toBe(true);
    expect(typeof value.normal).toBe('number');
    expect(stringifySync(value, { indent: 0 })).toBe('{"pi":3.141592653589793238462643383279,"tiny":1.234567890123456789e-5,"normal":12.5}');
  });

  it('keeps huge and tiny exponents instead of turning them into null or zero', () => {
    const value = parseOk('{"huge": 1e400, "small": 1e-400}') as Record<string, unknown>;
    expect(isRawNumber(value.huge)).toBe(true);
    expect(isRawNumber(value.small)).toBe(true);
    expect(stringifySync(value, { indent: 0 })).toBe('{"huge":1e400,"small":1e-400}');
  });

  it('leaves ordinary numbers and equivalent spellings as native numbers', () => {
    const value = parseOk('{"a": 1.0, "b": 1e3, "c": 0.1, "d": -42, "e": 1.2345678901234567}') as Record<string, unknown>;
    expect(value).toEqual({ a: 1, b: 1000, c: 0.1, d: -42, e: 1.2345678901234567 });
    expect(parseNumberToken('0.50')).toBe(0.5);
    expect(parseNumberToken('1e-7')).toBe(1e-7);
    expect(parseNumberToken('12345678901234567890')).toBe(12345678901234567890n);
    expect(parseNumberToken('abc')).toBeNull();
    expect(parseNumberToken('0x10')).toBeNull();
    expect(parseNumberToken('')).toBeNull();
  });

  it('compares numbers by exact decimal value', () => {
    expect(numericValuesEqual(1, 1n)).toBe(true);
    expect(numericValuesEqual(1.0, new RawNumber('1.00'))).toBe(true);
    expect(numericValuesEqual(new RawNumber('0.1234567890123456789'), 0.1234567890123457)).toBe(false);
    expect(numericValuesEqual(new RawNumber('0.1234567890123456789'), new RawNumber('0.1234567890123456789'))).toBe(true);
    expect(canonicalDecimal('1000')).toBe('1e3');
    expect(canonicalDecimal('0.00100')).toBe('1e-3');
    expect(canonicalDecimal('-0')).toBe('0');
    expect(canonicalDecimal('abc')).toBeNull();
  });

  it('detects when the lossless parser is needed', () => {
    expect(needsLosslessNumbers('{"a": 1, "b": 2.5}')).toBe(false);
    expect(needsLosslessNumbers('{"id": 12345678901234567890}')).toBe(true);
    expect(needsLosslessNumbers('{"x": 0.1234567890123456789}')).toBe(true);
    expect(needsLosslessNumbers('{"x": 1e400}')).toBe(true);
    expect(needsLosslessNumbers('{"x": 1.50000000000000000000}')).toBe(false);
  });

  it('treats RawNumber as a number primitive in type helpers', () => {
    const raw = new RawNumber('0.1234567890123456789');
    expect(getType(raw)).toBe('number');
    expect(isContainer(raw)).toBe(false);
    expect(String(raw)).toBe('0.1234567890123456789');
    expect(Number(raw)).toBeCloseTo(0.1234567890123457);
    expect(previewValue(raw)).toBe('0.1234567890123456789');
    expect(previewValue({ a: [raw] })).toContain('0.1234567890123456789');
  });

  it('serializes asynchronously through the iterative path', async () => {
    const value = parseOk('{"raw": 0.1234567890123456789012345, "list": [1, 2]}');
    expect(await stringifyAsync(value, { indent: 2 })).toBe('{\n  "raw": 0.1234567890123456789012345,\n  "list": [\n    1,\n    2\n  ]\n}');
    expect(await stringifyAsync({ plain: [1, 2] }, { indent: 0 })).toBe('{"plain":[1,2]}');
  });

  it('deep-clones documents while preserving RawNumber identity and bigint values', () => {
    const value = parseOk('{"raw": 0.1234567890123456789012, "big": 9007199254740993, "nested": [{"x": 1}]}') as Record<string, unknown>;
    const copy = deepClone(value) as Record<string, unknown>;
    expect(copy).not.toBe(value);
    expect(copy.nested).not.toBe(value.nested);
    expect(isRawNumber(copy.raw)).toBe(true);
    expect((copy.raw as RawNumber).raw).toBe('0.1234567890123456789012');
    expect(copy.big).toBe(9007199254740993n);
    expect(copy).toEqual(value);
  });

  it('handles edits through TreeModel without losing digits or creating duplicate history entries', () => {
    const value = parseOk('{"price": 19.999999999999999999}');
    const model = new TreeModel(value);
    model.expand(model.root);
    const root = model.root;
    const node = model.getChild(root, 0);
    expect(node.type).toBe('number');
    expect(model.history.canUndo).toBe(false);
    // Same exact number: no-op (no history entry).
    expect(model.setValue(node, parseNumericText('19.999999999999999999')!)).toBe(false);
    expect(model.history.canUndo).toBe(false);
    // New precise number: edits and serializes exactly.
    expect(model.setValue(node, parseNumericText('20.000000000000000001')!)).toBe(true);
    expect(stringifySync(model.value, { indent: 0 })).toBe('{"price":20.000000000000000001}');
    // Duplicating a node keeps the raw number intact.
    model.duplicate([node]);
    expect(stringifySync(model.value, { indent: 0 })).toBe('{"price":20.000000000000000001,"price2":20.000000000000000001}');
    // Sorting by value treats RawNumber as a number, not as an object.
    expect(stringifySync(parseOk('[1.0000000000000000001, 0.5, 2]'), { indent: 0 })).toBe('[1.0000000000000000001,0.5,2]');
  });

  it('treats RawNumber as a leaf in search and stats', () => {
    const value = parseOk('{"a": 1.234567890123456789012345, "b": {"c": 2}}');
    const search = searchIter(value, { query: '1.234567890123456789', regex: false, caseSensitive: true, scope: 'all' }, 100);
    let found = search.next();
    while (!found.done) found = search.next();
    expect(found.value.matches).toHaveLength(1);
    expect(found.value.matches[0].type).toBe('number');
    expect(found.value.matches[0].path).toEqual(['a']);
    const statsIter_ = statsIter(value, 64);
    let step = statsIter_.next();
    while (!step.done) step = statsIter_.next();
    expect(step.value.numbers).toBe(2);
    expect(step.value.objects).toBe(2);
    expect(step.value.arrays).toBe(0);
    expect(step.value.bigNumbers).toBe(1);
  });

  it('compares RawNumber values structurally and reports exact changes', () => {
    const left = parseOk('{"a": 0.12345678901234567890, "b": 1}');
    const right = parseOk('{"a": 0.12345678901234567891, "b": 1.0}');
    expect(deepEqual(parseOk('{"a": 1.0}'), parseOk('{"a": 1}'))).toBe(true);
    const result = diffJson(left, right);
    expect(result.changed).toBe(1);
    expect(result.rows[0].text).toBe('~ $.a: 0.12345678901234567890 → 0.12345678901234567891');
  });

  it('converts to native numbers only for external engines', () => {
    const value = parseOk('{"a": 0.1234567890123456789, "list": [1, {"b": 2}]}');
    expect(containsRawNumber(value)).toBe(true);
    expect(containsRawNumber({ a: 1 })).toBe(false);
    const native = toNativeNumbers(value) as { a: number; list: unknown[] };
    expect(typeof native.a).toBe('number');
    expect(native.list[0]).toBe(1);
    const plain = { a: 1 };
    expect(toNativeNumbers(plain)).toBe(plain);
  });

  it('survives structured clone and postMessage-style copying (branded plain objects)', () => {
    const value = parseOk('{"a": 19.999999999999999999, "b": [1.0000000000000000001]}') as { a: unknown; b: unknown[] };
    const clone = structuredClone(value) as { a: unknown; b: unknown[] };
    // structuredClone strips prototypes; the brand keeps the value recognised as a number.
    expect(clone.a instanceof RawNumber).toBe(false);
    expect(isRawNumber(clone.a)).toBe(true);
    expect(isRawNumber(clone.b[0])).toBe(true);
    expect(getType(clone.a)).toBe('number');
    expect(isContainer(clone.a)).toBe(false);
    expect(numericText(clone.a as RawNumber)).toBe('19.999999999999999999');
    expect(previewValue(clone.a)).toBe('19.999999999999999999');
    expect(containsRawNumber(clone)).toBe(true);
    expect(stringifySync(clone, { indent: 0 })).toBe('{"a":19.999999999999999999,"b":[1.0000000000000000001]}');
    const native = toNativeNumbers(clone) as { a: number; b: number[] };
    expect(typeof native.a).toBe('number');
    expect(typeof native.b[0]).toBe('number');
    expect(deepEqual(clone.a, new RawNumber('19.999999999999999999'))).toBe(true);
    expect(deepCopyKeepsRaw(clone)).toBe(true);
  });

  it('compares decimal numbers exactly', () => {
    expect(compareDecimalText('19.999999999999999998', '19.999999999999999999')).toBe(-1);
    expect(compareDecimalText('19.999999999999999999', '19.999999999999999998')).toBe(1);
    expect(compareDecimalText('1.0', '1e0')).toBe(0);
    expect(compareDecimalText('100', '99.999999999999999999')).toBe(1);
    expect(compareDecimalText('-2.0000000000000000001', '-2')).toBe(-1);
    expect(compareDecimalText('-0', '0')).toBe(0);
    expect(compareDecimalText('-0', '0.0000000000000000001')).toBe(-1);
    expect(compareDecimalText('0.0000000000000000001', '0')).toBe(1);
    expect(compareDecimalText('1e400', '9e399')).toBe(1);
    expect(compareDecimalText('1e-400', '0')).toBe(1);
    expect(compareDecimalText('abc', '1')).toBeNull();
    expect(compareNumericValues(10n, new RawNumber('10.000000000000000000'))).toBe(0);
    expect(compareNumericValues(new RawNumber('9007199254740993.0000000000000001'), 9007199254740992)).toBe(1);
    expect(compareNumericValues(1, 1n)).toBe(0);
    expect(isJsonNumberText('-12.5e+3')).toBe(true);
    expect(isJsonNumberText('Infinity')).toBe(false);
  });

  it('sorts raw decimals and big integers by exact value in TreeModel', () => {
    const model = new TreeModel(parseOk('[19.999999999999999999, 2, 19.999999999999999998, 10, 0.5, -2.0000000000000000001, -2]'));
    model.sort(model.root, 'value', 'asc');
    expect(stringifySync(model.value, { indent: 0 })).toBe('[-2.0000000000000000001,-2,0.5,2,10,19.999999999999999998,19.999999999999999999]');
    model.sort(model.root, 'value', 'desc');
    expect(stringifySync(model.value, { indent: 0 })).toBe('[19.999999999999999999,19.999999999999999998,10,2,0.5,-2,-2.0000000000000000001]');
    const big = new TreeModel(parseOk('[9007199254740993, 9007199254740992, 9007199254740994]'));
    big.sort(big.root, 'value', 'asc');
    expect(stringifySync(big.value, { indent: 0 })).toBe('[9007199254740992,9007199254740993,9007199254740994]');
  });

  it('converts very deep documents iteratively without overflowing the stack', () => {
    let value: unknown = parseOk('0.12345678901234567890123');
    for (let i = 0; i < 20_000; i++) value = [value];
    const native = toNativeNumbers(value) as unknown[];
    let current: unknown = native;
    let depth = 0;
    while (Array.isArray(current)) {
      current = current[0];
      depth++;
    }
    expect(depth).toBe(20_000);
    expect(typeof current).toBe('number');
  });

  it('fails loudly when a RawNumber reaches a plain JSON.stringify call', () => {
    const raw = new RawNumber('19.999999999999999999');
    expect(() => JSON.stringify(raw)).toThrow(/RawNumber cannot be serialized with JSON\.stringify/);
    expect(() => JSON.stringify({ price: raw })).toThrow(/RawNumber cannot be serialized/);
    expect(() => JSON.stringify([parseOk('1e400')])).toThrow(/RawNumber cannot be serialized/);
    // The branded structured-clone copy is still handled by the app serializer.
    expect(stringifySync(structuredClone({ price: raw }), { indent: 0 })).toBe('{"price":19.999999999999999999}');
  });

  it('serializes previews and cells exactly without internal markers or JSON.stringify', () => {
    const raw = new RawNumber('0.1234567890123456789');
    const serialized = stringifySync({ a: [raw] }, { indent: 0 });
    expect(serialized).toBe('{"a":[0.1234567890123456789]}');
    expect(previewValue({ a: [raw] })).toBe('{"a":[0.1234567890123456789]}');
    expect(previewValue({ a: [raw] })).not.toContain('__jsonStudioRawNumber');
    expect(safeStringify({ big: 123456789012345678901n, raw, nested: [true, null] })).toBe(
      '{"big":123456789012345678901,"raw":0.1234567890123456789,"nested":[true,null]}',
    );
    // Previews of huge containers stop early instead of building the full JSON text.
    const huge = { items: Array.from({ length: 50_000 }, () => 'abcdefghij') };
    const preview = previewValue(huge, 40);
    expect(preview.length).toBe(41);
    expect(preview.endsWith('…')).toBe(true);
    expect(preview.startsWith('{"items":["abcdefghij"')).toBe(true);
    // Deep nesting is capped instead of overflowing the stack.
    let deep: unknown = 1;
    for (let index = 0; index < 5_000; index++) deep = [deep];
    const deepPreview = previewValue(deep, 500);
    expect(deepPreview).toContain('"…"');
    expect(deepPreview.length).toBeLessThanOrEqual(501);
  });

  it('caches native-number conversions per root and invalidates them on tree edits', () => {
    const value = parseOk('{"a": 0.1234567890123456789012, "b": 2}') as Record<string, unknown>;
    const first = toNativeNumbers(value) as Record<string, unknown>;
    expect(first).not.toBe(value);
    expect(typeof first.a).toBe('number');
    // Same root, no edits: cached copy is reused (no second clone).
    expect(toNativeNumbers(value)).toBe(first);
    const noRaw = { plain: [1, 2, 3] };
    expect(toNativeNumbers(noRaw)).toBe(noRaw);
    expect(toNativeNumbers(noRaw)).toBe(noRaw);

    const model = new TreeModel(parseOk('{"a": 0.1234567890123456789012, "b": 2}'));
    model.expand(model.root);
    const before = toNativeNumbers(model.value) as Record<string, unknown>;
    expect(toNativeNumbers(model.value)).toBe(before);
    model.setValue(model.getChild(model.root, 1), new RawNumber('9.999999999999999999'));
    const after = toNativeNumbers(model.value) as Record<string, unknown>;
    expect(after).not.toBe(before);
    expect(after.b).toBe(9.999999999999999999);
  });
});

function deepCopyKeepsRaw(value: { a: unknown }): boolean {
  const copy = deepClone(value);
  return isRawNumber(copy.a);
}
