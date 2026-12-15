/**
 * Lossless numbers.
 *
 * JSON numbers are IEEE-754 doubles once parsed by `Number`, which silently
 * rounds decimals such as 0.1234567890123456789 and turns 1e400 into Infinity.
 * Integers beyond 2^53 are kept as `bigint`; other numbers that cannot round-trip
 * exactly are wrapped in a `RawNumber`, which keeps the original lexeme so the
 * document can be serialized (and edited) without losing digits.
 *
 * `RawNumber` is treated as a JSON number everywhere (see `getType`), never as a
 * container.
 *
 * Structured clone / postMessage strips prototypes, so class instances also
 * carry an enumerable brand property. `isRawNumber` recognises both real
 * instances and their cloned plain-object form, and all helpers read `.raw`
 * directly. Because a cloned copy has no `toString()`, use `numericText(value)`
 * (or `.raw`) rather than `String(value)` for display.
 */
export const RAW_NUMBER_BRAND = '__jsonStudioRawNumber';

export class RawNumber {
  readonly raw: string;
  /** Enumerable brand so structured-cloned copies are still recognised. */
  readonly __jsonStudioRawNumber = true;

  constructor(raw: string) {
    this.raw = raw;
  }

  toString(): string {
    return this.raw;
  }

  valueOf(): number {
    return Number(this.raw);
  }

  /**
   * Fail loudly if a raw number ever reaches a plain JSON.stringify call.
   * JSON.stringify cannot emit a raw numeric literal, so silently returning
   * anything here would corrupt data (or leak an internal marker object).
   */
  toJSON(): never {
    throw new Error('RawNumber cannot be serialized with JSON.stringify; use stringifySync/stringifyAsync or convert with toNativeNumbers().');
  }
}

export function isRawNumber(value: unknown): value is RawNumber {
  if (value instanceof RawNumber) return true;
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { raw?: unknown; __jsonStudioRawNumber?: unknown };
  return candidate.__jsonStudioRawNumber === true && typeof candidate.raw === 'string';
}

export type NumericValue = number | bigint | RawNumber;

export function isNumericValue(value: unknown): value is NumericValue {
  return typeof value === 'number' || typeof value === 'bigint' || isRawNumber(value);
}

/** Exact text of a numeric value ("0.1234567890123456789", "42", "9007199254740993"). */
export function numericText(value: NumericValue): string {
  if (typeof value === 'bigint') return value.toString();
  if (isRawNumber(value)) return value.raw;
  return String(value);
}

/** True when two numeric values denote the same JSON number lexeme. */
export function numericValuesEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!isNumericValue(left) || !isNumericValue(right)) return false;
  const a = numericText(left);
  const b = numericText(right);
  if (a === b) return true;
  const canonicalA = canonicalDecimal(a);
  return canonicalA !== null && canonicalA === canonicalDecimal(b);
}

/**
 * Normalize a decimal number string to `[-]<digits>e<exponent>` with no leading
 * or trailing zeros, so that different spellings of the same exact value
 * ("1.0", "1e0", "10e-1") compare equal. Returns null for non-decimal input.
 */
export function canonicalDecimal(text: string): string | null {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) return null;
  const intPart = match[2];
  const fracPart = match[3] ?? '';
  const exponent = match[4] ? Number(match[4]) : 0;
  if (!Number.isFinite(exponent)) return null;
  let digits = (intPart + fracPart).replace(/^0+/, '');
  let exp = exponent - fracPart.length;
  if (digits === '') return '0';
  let end = digits.length;
  while (end > 0 && digits[end - 1] === '0') end--;
  exp += digits.length - end;
  digits = digits.slice(0, end);
  return `${match[1] === '-' ? '-' : ''}${digits}e${exp}`;
}

const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** True when the text is a valid JSON number token. */
export function isJsonNumberText(text: string): boolean {
  return JSON_NUMBER.test(text);
}

interface DecimalParts {
  negative: boolean;
  digits: string;
  exp: number;
  zero: boolean;
}

function decomposeDecimal(text: string): DecimalParts | null {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) return null;
  const fracPart = match[3] ?? '';
  const exponent = match[4] ? Number(match[4]) : 0;
  if (!Number.isFinite(exponent)) return null;
  let digits = (match[2] + fracPart).replace(/^0+/, '');
  let exp = exponent - fracPart.length;
  if (digits === '') return { negative: false, digits: '', exp: 0, zero: true };
  let end = digits.length;
  while (end > 0 && digits[end - 1] === '0') end--;
  exp += digits.length - end;
  digits = digits.slice(0, end);
  return { negative: match[1] === '-', digits, exp, zero: false };
}

/**
 * Exact numeric comparison of two decimal number strings of any length.
 * Returns -1 / 0 / 1, or null when either text is not a decimal number.
 */
export function compareDecimalText(left: string, right: string): number | null {
  const a = decomposeDecimal(left);
  const b = decomposeDecimal(right);
  if (!a || !b) return null;
  if (a.zero && b.zero) return 0;
  if (a.zero) return b.negative ? 1 : -1;
  if (b.zero) return a.negative ? -1 : 1;
  if (a.negative !== b.negative) return a.negative ? -1 : 1;
  const sign = a.negative ? -1 : 1;
  // Position of the most significant digit determines the magnitude order.
  const magnitudeA = a.digits.length + a.exp;
  const magnitudeB = b.digits.length + b.exp;
  if (magnitudeA !== magnitudeB) return sign * (magnitudeA > magnitudeB ? 1 : -1);
  const length = Math.max(a.digits.length, b.digits.length);
  for (let index = 0; index < length; index++) {
    const digitA = a.digits.charCodeAt(index) || 48;
    const digitB = b.digits.charCodeAt(index) || 48;
    if (digitA !== digitB) return sign * (digitA < digitB ? -1 : 1);
  }
  return 0;
}

/** Exact numeric comparison of BigInt, number and RawNumber values. */
export function compareNumericValues(left: NumericValue, right: NumericValue): number {
  const compared = compareDecimalText(numericText(left), numericText(right));
  return compared ?? 0;
}

/**
 * Parse one JSON number token into the most natural lossless representation:
 * safe integers stay `number`, larger integers become `bigint`, decimals that
 * round-trip exactly stay `number`, everything else becomes a `RawNumber`.
 * Returns null when the text is not a valid JSON number.
 */
export function parseNumberToken(raw: string): number | bigint | RawNumber | null {
  const text = raw.trim();
  if (!JSON_NUMBER.test(text)) return null;
  if (/^-?\d+$/.test(text)) {
    if (text === '-0') return -0;
    const numeric = Number(text);
    if (Number.isSafeInteger(numeric) && String(numeric) === text) return numeric;
    try {
      return BigInt(text);
    } catch {
      return numeric;
    }
  }
  const numeric = Number(text);
  if (Number.isFinite(numeric)) {
    const expected = canonicalDecimal(text);
    if (expected !== null && expected === canonicalDecimal(String(numeric))) return numeric;
  }
  return new RawNumber(text);
}

const NUMBER_TOKEN = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

/**
 * Cheap pre-scan used to decide whether the lossless parser is needed.
 * May return true for digit runs inside strings (only costs a little speed).
 */
export function needsLosslessNumbers(text: string): boolean {
  NUMBER_TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = NUMBER_TOKEN.exec(text)) !== null) {
    const token = match[0];
    const eIndex = token.search(/[eE]/);
    const exponent = eIndex >= 0 ? Number(token.slice(eIndex + 1)) : 0;
    if (exponent > 300 || exponent < -300) return true;
    const mantissa = eIndex >= 0 ? token.slice(0, eIndex) : token;
    const dot = mantissa.indexOf('.');
    if (dot < 0) {
      // Plain integer: more than 15 digits may exceed Number.MAX_SAFE_INTEGER.
      if (mantissa.replace('-', '').length > 15) return true;
    } else {
      const digits = (mantissa.slice(0, dot) + mantissa.slice(dot + 1)).replace('-', '').replace(/^0+/, '').replace(/0+$/, '');
      if (digits.length > 15) return true;
    }
  }
  return false;
}

/** True when the value graph contains any RawNumber (iterative, short-circuits). */
export function containsRawNumber(value: unknown): boolean {
  if (isRawNumber(value)) return true;
  if (value === null || typeof value !== 'object') return false;
  const stack: unknown[] = [value];
  while (stack.length) {
    const current = stack.pop();
    if (Array.isArray(current)) {
      for (const item of current) {
        if (isRawNumber(item)) return true;
        if (item !== null && typeof item === 'object') stack.push(item);
      }
    } else if (current !== null && typeof current === 'object') {
      for (const item of Object.values(current as Record<string, unknown>)) {
        if (isRawNumber(item)) return true;
        if (item !== null && typeof item === 'object') stack.push(item);
      }
    }
  }
  return false;
}

/**
 * Cache of converted native-number copies keyed by the root value object they were
 * built from. Invalidated explicitly by TreeModel.afterEdit (values are mutated in
 * place there); parsed values that are replaced get a new identity and are collected
 * with their cache entry. Documents without raw decimals are cached as themselves, so
 * repeated queries/schema runs do not rescan the whole value graph either.
 */
const nativeCache = new WeakMap<object, unknown>();

/** Drop the cached native-number conversion of a value graph (call after in-place edits). */
export function invalidateNativeNumbers(root: unknown): void {
  if (root !== null && typeof root === 'object' && !isRawNumber(root)) nativeCache.delete(root as object);
}

/**
 * Clone a document replacing every RawNumber with its double approximation.
 * Used only where an external engine needs native numbers (queries, schema
 * validation, non-JSON export formats). Returns the original value when it has
 * no RawNumber. Iterative so very deep documents cannot overflow the stack.
 * The result is cached per root object; call `invalidateNativeNumbers` after
 * mutating a cached graph in place.
 */
export function toNativeNumbers<T>(value: T): T {
  if (isRawNumber(value)) return Number(value.raw) as unknown as T;
  if (value === null || typeof value !== 'object') return value;
  const rootObject = value as object;
  const cachedEntry = nativeCache.get(rootObject);
  if (cachedEntry !== undefined) return cachedEntry as T;
  if (!containsRawNumber(value)) {
    nativeCache.set(rootObject, value);
    return value;
  }
  const root: unknown = Array.isArray(value) ? [] : {};
  const stack: Array<{ source: Record<string, unknown> | unknown[]; target: Record<string, unknown> | unknown[] }> = [
    { source: value as Record<string, unknown> | unknown[], target: root as Record<string, unknown> | unknown[] },
  ];
  const convert = (item: unknown): unknown => {
    if (isRawNumber(item)) return Number(item.raw);
    if (item === null || typeof item !== 'object') return item;
    const target: unknown = Array.isArray(item) ? [] : {};
    stack.push({ source: item as Record<string, unknown> | unknown[], target: target as Record<string, unknown> | unknown[] });
    return target;
  };
  while (stack.length) {
    const { source, target } = stack.pop() as (typeof stack)[number];
    if (Array.isArray(source)) {
      const out = target as unknown[];
      for (let index = 0; index < source.length; index++) out[index] = convert(source[index]);
    } else {
      const out = target as Record<string, unknown>;
      for (const key of Object.keys(source)) out[key] = convert(source[key]);
    }
  }
  nativeCache.set(rootObject, root);
  return root as T;
}
