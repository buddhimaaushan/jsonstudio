/**
 * High-throughput streaming JSON validator and profiler.
 *
 * Works directly on UTF-8 bytes (structural characters are ASCII and can never
 * appear as UTF-8 continuation bytes), so chunks may split anywhere — even in
 * the middle of a multi-byte character. No objects or tokens are allocated,
 * which keeps memory flat and speed high (hundreds of MB/s on typical desktops).
 */

import { toPathString } from './types';

export interface DuplicateSample {
  /** JSONPath of the duplicate key (decoded keys; `$` for the root). */
  path: string;
  /** Decoded key text. */
  key: string;
  /** Byte offset of the duplicate key's opening quote. */
  offset: number;
}

export interface StreamScanStats {
  bytes: number;
  nodes: number;
  objects: number;
  arrays: number;
  strings: number;
  numbers: number;
  booleans: number;
  nulls: number;
  keys: number;
  maxDepth: number;
  /** Duplicate object keys found (compared by raw key bytes; escaped equivalents such as "a" and "\u0061" are not merged). */
  duplicateKeys: number;
  /** Byte offsets of the first few duplicate keys. */
  duplicateOffsets: number[];
  /** Paths + keys + offsets of the first few duplicate keys (aligned with duplicateOffsets). */
  duplicateSamples: DuplicateSample[];
  /** True when an object had too many keys or key bytes and duplicate checking stopped for it. */
  duplicateCheckLimited: boolean;
}

export class JsonScanError extends Error {
  readonly offset: number;
  constructor(message: string, offset: number) {
    super(message);
    this.name = 'JsonScanError';
    this.offset = offset;
  }
}

type Expect = 'keyOrEnd' | 'key' | 'colon' | 'value' | 'valueOrEnd' | 'commaOrEnd';

interface Frame {
  kind: 'object' | 'array';
  expect: Expect;
  /** Raw key bytes (one char per byte) seen in this object, or null when tracking is disabled. */
  keys?: Set<string> | null;
  /** Total stored key characters for this object (used for the byte cap). */
  keyBytes?: number;
  /** Segment of this container inside its parent (raw key bytes for objects, index for arrays; null at root). */
  segment?: string | number | null;
  /** Raw key of the property currently being parsed in an object (set when the key closes). */
  currentKey?: string;
  /** Number of array elements whose values have started (for path indices). */
  childIndex?: number;
}

const utf8Decoder = new TextDecoder();

/** Decode raw key bytes (one code unit per byte) into the JSON string value. */
function decodeRawKey(raw: string): string {
  try {
    const bytes = new Uint8Array(raw.length);
    for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
    const text = utf8Decoder.decode(bytes);
    return JSON.parse(`"${text}"`) as string;
  } catch {
    return raw;
  }
}

const LITERALS = ['true', 'false', 'null'] as const;
const MAX_DEPTH = 1_000_000;
/** Per-object caps so a pathological object with millions of keys or giant keys cannot exhaust memory. */
export const MAX_TRACKED_KEYS_PER_OBJECT = 100_000;
export const MAX_TRACKED_KEY_BYTES_PER_OBJECT = 4 * 1024 * 1024;
const MAX_DUPLICATE_OFFSETS = 8;

const isWhitespace = (b: number) => b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d;
const isDigit = (b: number) => b >= 0x30 && b <= 0x39;
const isHex = (b: number) => isDigit(b) || (b >= 0x41 && b <= 0x46) || (b >= 0x61 && b <= 0x66);

export class StreamingJsonScanner {
  private readonly stack: Frame[] = [];
  private rootStarted = false;
  private rootDone = false;

  private inString = false;
  private stringIsKey = false;
  private escapeNext = false;
  private unicodeRemaining = 0;
  /** Raw bytes (one UTF-16 code unit per byte) of the key currently being read. */
  private keyText = '';
  private keyStartOffset = 0;
  private pendingSegment: string | number | null = null;
  private duplicateKeys = 0;
  private duplicateOffsets: number[] = [];
  private duplicateSamples: DuplicateSample[] = [];
  private duplicateCheckLimited = false;

  private literal = -1;
  private literalIndex = 0;

  /** 0 = none, 1 = after '-', 2 = int digits, 3 = zero, 4 = after '.', 5 = fraction, 6 = after e, 7 = exp sign, 8 = exp digits */
  private numberState = 0;

  private objects = 0;
  private arrays = 0;
  private strings = 0;
  private numbers = 0;
  private booleans = 0;
  private nulls = 0;
  private keys = 0;
  private maxDepth = 0;
  private byteCount = 0;
  private ended = false;

  get bytes(): number {
    return this.byteCount;
  }

  stats(): StreamScanStats {
    return {
      bytes: this.byteCount,
      nodes: this.objects + this.arrays + this.strings + this.numbers + this.booleans + this.nulls,
      objects: this.objects,
      arrays: this.arrays,
      strings: this.strings,
      numbers: this.numbers,
      booleans: this.booleans,
      nulls: this.nulls,
      keys: this.keys,
      maxDepth: this.maxDepth,
      duplicateKeys: this.duplicateKeys,
      duplicateOffsets: this.duplicateOffsets,
      duplicateSamples: this.duplicateSamples,
      duplicateCheckLimited: this.duplicateCheckLimited,
    };
  }

  write(input: Uint8Array | string): void {
    if (this.ended) throw new JsonScanError('Scanner already finished', this.byteCount);
    const chunk = typeof input === 'string' ? new TextEncoder().encode(input) : input;
    for (let i = 0; i < chunk.length; i++) {
      this.consume(chunk[i]);
      this.byteCount++;
    }
  }

  end(): StreamScanStats {
    if (this.ended) return this.stats();
    this.ended = true;
    if (this.inString) this.fail('Unterminated string');
    if (this.escapeNext || this.unicodeRemaining > 0) this.fail('Unterminated escape sequence in string');
    if (this.literal >= 0) this.fail(`Unexpected end of input in '${LITERALS[this.literal]}'`);
    if (this.numberState !== 0) {
      this.finishNumber();
      if (this.numberState !== 0) this.fail('Invalid number');
    }
    if (!this.rootStarted) this.fail('The document is empty');
    if (!this.rootDone || this.stack.length) this.fail('Unexpected end of JSON input');
    return this.stats();
  }

  private fail(message: string): never {
    throw new JsonScanError(message, this.byteCount);
  }

  private describe(byte: number): string {
    if (byte >= 0x20 && byte < 0x7f) return `'${String.fromCharCode(byte)}'`;
    return `byte 0x${byte.toString(16).padStart(2, '0')}`;
  }

  /** Records the path segment of the value that is about to start, when the value is allowed. */
  private expectingValue(): boolean {
    if (!this.stack.length) {
      if (this.rootStarted) return false;
      this.rootStarted = true;
      this.pendingSegment = null;
      return true;
    }
    const top = this.stack[this.stack.length - 1];
    if (top.kind === 'object') {
      if (top.expect !== 'value') return false;
      this.pendingSegment = top.currentKey ?? '';
      return true;
    }
    if (top.expect !== 'value' && top.expect !== 'valueOrEnd') return false;
    const index = top.childIndex ?? 0;
    top.childIndex = index + 1;
    this.pendingSegment = index;
    return true;
  }

  /** JSONPath of a just-closed duplicate key in the current object frame. */
  private duplicatePath(keyRaw: string): string {
    const segments: Array<string | number> = [];
    for (const frame of this.stack) {
      if (frame.segment === undefined || frame.segment === null) continue;
      segments.push(typeof frame.segment === 'number' ? frame.segment : decodeRawKey(frame.segment));
    }
    segments.push(decodeRawKey(keyRaw));
    return toPathString(segments);
  }

  private valueDone(): void {
    if (!this.stack.length) {
      this.rootDone = true;
      return;
    }
    this.stack[this.stack.length - 1].expect = 'commaOrEnd';
  }

  private finishNumber(): void {
    const state = this.numberState;
    if (state !== 2 && state !== 3 && state !== 5 && state !== 8) {
      this.fail('Invalid number');
    }
    this.numberState = 0;
    this.numbers++;
    this.valueDone();
  }

  private consume(b: number): void {
    // ------------------------------------------------ strings
    if (this.inString) {
      const closing = b === 0x22 && !this.escapeNext && this.unicodeRemaining === 0;
      if (closing) {
        this.inString = false;
        if (this.stringIsKey) {
          this.keys++;
          const top = this.stack[this.stack.length - 1];
          top.expect = 'colon';
          if (top.keys) {
            // Exact raw key bytes: no hashing, so there are no hash collisions.
            const key = this.keyText;
            if (top.keys.has(key)) {
              this.duplicateKeys++;
              if (this.duplicateSamples.length < MAX_DUPLICATE_OFFSETS) {
                this.duplicateOffsets.push(this.keyStartOffset);
                this.duplicateSamples.push({
                  path: this.duplicatePath(key),
                  key: decodeRawKey(key),
                  offset: this.keyStartOffset,
                });
              }
            } else if (
              top.keys.size >= MAX_TRACKED_KEYS_PER_OBJECT ||
              (top.keyBytes ?? 0) + key.length > MAX_TRACKED_KEY_BYTES_PER_OBJECT
            ) {
              top.keys = null;
              top.keyBytes = 0;
              this.duplicateCheckLimited = true;
            } else {
              top.keys.add(key);
              top.keyBytes = (top.keyBytes ?? 0) + key.length;
            }
          }
          top.currentKey = this.keyText;
        } else {
          this.strings++;
          this.valueDone();
        }
        return;
      }
      if (this.stringIsKey) this.keyText += String.fromCharCode(b);
      if (this.escapeNext) {
        this.escapeNext = false;
        if (b === 0x75) {
          this.unicodeRemaining = 4;
          return;
        }
        if (b === 0x22 || b === 0x5c || b === 0x2f || b === 0x62 || b === 0x66 || b === 0x6e || b === 0x72 || b === 0x74) return;
        this.fail(`Invalid escape sequence \\${this.describe(b)}`);
      }
      if (this.unicodeRemaining > 0) {
        if (!isHex(b)) this.fail(`Invalid unicode escape: ${this.describe(b)}`);
        this.unicodeRemaining--;
        return;
      }
      if (b === 0x5c) {
        this.escapeNext = true;
        return;
      }
      if (b < 0x20) this.fail('Unescaped control character in string');
      return;
    }

    // ------------------------------------------------ literals
    if (this.literal >= 0) {
      const expected = LITERALS[this.literal];
      if (b !== expected.charCodeAt(this.literalIndex)) {
        this.fail(`Invalid literal, expected '${expected}'`);
      }
      this.literalIndex++;
      if (this.literalIndex >= expected.length) {
        if (this.literal === 0 || this.literal === 1) this.booleans++;
        else this.nulls++;
        this.literal = -1;
        this.valueDone();
      }
      return;
    }

    // ------------------------------------------------ numbers
    if (this.numberState !== 0) {
      const state = this.numberState;
      if (isDigit(b)) {
        if (state === 1) this.numberState = b === 0x30 ? 3 : 2;
        else if (state === 2) this.numberState = 2;
        else if (state === 3) this.fail('Leading zeros are not allowed in numbers');
        else if (state === 4) this.numberState = 5;
        else if (state === 5) this.numberState = 5;
        else if (state === 6) this.numberState = 8;
        else if (state === 7) this.numberState = 8;
        else this.numberState = 8;
        return;
      }
      if (b === 0x2e) {
        if (state === 2 || state === 3) {
          this.numberState = 4;
          return;
        }
        this.fail('Invalid number');
      }
      if (b === 0x65 || b === 0x45) {
        if (state === 3 || state === 5) {
          this.numberState = 6;
          return;
        }
        this.fail('Invalid number');
      }
      if (b === 0x2b || b === 0x2d) {
        if (state === 6) {
          this.numberState = 7;
          return;
        }
        this.fail('Invalid number');
      }
      // A delimiter ends the number; re-process this byte as structure.
      if (isWhitespace(b) || b === 0x2c || b === 0x7d || b === 0x5d) {
        this.finishNumber();
      } else {
        this.fail('Invalid number');
      }
      // fall through to process the whitespace / delimiter below
    }

    // ------------------------------------------------ whitespace
    if (isWhitespace(b)) return;

    // ------------------------------------------------ structure
    switch (b) {
      case 0x7b: {
        // {
        if (!this.expectingValue()) this.fail('Unexpected "{"');
        this.objects++;
        this.stack.push({
          kind: 'object',
          expect: 'keyOrEnd',
          keys: new Set<string>(),
          keyBytes: 0,
          segment: this.pendingSegment,
          currentKey: '',
        });
        if (this.stack.length > this.maxDepth) this.maxDepth = this.stack.length;
        if (this.stack.length > MAX_DEPTH) this.fail('Maximum nesting depth exceeded');
        return;
      }
      case 0x5b: {
        // [
        if (!this.expectingValue()) this.fail('Unexpected "["');
        this.arrays++;
        this.stack.push({ kind: 'array', expect: 'valueOrEnd', segment: this.pendingSegment, childIndex: 0 });
        if (this.stack.length > this.maxDepth) this.maxDepth = this.stack.length;
        if (this.stack.length > MAX_DEPTH) this.fail('Maximum nesting depth exceeded');
        return;
      }
      case 0x7d: {
        // }
        const top = this.stack[this.stack.length - 1];
        if (!top || top.kind !== 'object' || (top.expect !== 'keyOrEnd' && top.expect !== 'commaOrEnd')) this.fail('Unexpected "}"');
        this.stack.pop();
        this.valueDone();
        return;
      }
      case 0x5d: {
        // ]
        const top = this.stack[this.stack.length - 1];
        if (!top || top.kind !== 'array' || (top.expect !== 'valueOrEnd' && top.expect !== 'commaOrEnd')) this.fail('Unexpected "]"');
        this.stack.pop();
        this.valueDone();
        return;
      }
      case 0x3a: {
        // :
        const top = this.stack[this.stack.length - 1];
        if (!top || top.kind !== 'object' || top.expect !== 'colon') this.fail('Unexpected ":"');
        top.expect = 'value';
        return;
      }
      case 0x2c: {
        // ,
        const top = this.stack[this.stack.length - 1];
        if (!top || top.expect !== 'commaOrEnd') this.fail('Unexpected ","');
        top.expect = top.kind === 'object' ? 'key' : 'value';
        return;
      }
      case 0x22: {
        // "
        const top = this.stack[this.stack.length - 1];
        if (top?.kind === 'object' && (top.expect === 'keyOrEnd' || top.expect === 'key')) {
          this.stringIsKey = true;
          this.keyText = '';
          this.keyStartOffset = this.byteCount;
        } else {
          if (!this.expectingValue()) this.fail('Unexpected string value');
          this.stringIsKey = false;
        }
        this.inString = true;
        return;
      }
      case 0x2d: {
        // -
        if (!this.expectingValue()) this.fail('Unexpected "-"');
        this.numberState = 1;
        return;
      }
      case 0x74: {
        // t
        if (!this.expectingValue()) this.fail('Unexpected "t"');
        this.literal = 0;
        this.literalIndex = 1;
        return;
      }
      case 0x66: {
        // f
        if (!this.expectingValue()) this.fail('Unexpected "f"');
        this.literal = 1;
        this.literalIndex = 1;
        return;
      }
      case 0x6e: {
        // n
        if (!this.expectingValue()) this.fail('Unexpected "n"');
        this.literal = 2;
        this.literalIndex = 1;
        return;
      }
      default: {
        if (isDigit(b)) {
          if (!this.expectingValue()) this.fail('Unexpected number');
          this.numberState = b === 0x30 ? 3 : 2;
          return;
        }
        this.fail(`Unexpected ${this.describe(b)}`);
      }
    }
  }
}
