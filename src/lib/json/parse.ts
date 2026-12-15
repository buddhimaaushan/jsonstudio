import { parse as parseLosslessJson } from 'lossless-json';
import type { JsonPath, JsonValue } from './types';
import { needsLosslessNumbers, parseNumberToken, type RawNumber } from './rawNumber';
import { DUPLICATE_SCAN_LIMIT, findDuplicateKeys } from './duplicates';

export { describeDuplicate, findDuplicateKeys } from './duplicates';

export interface JsonError {
  message: string;
  line: number;
  column: number;
  position: number;
}

export type ParseResult =
  | { ok: true; value: JsonValue; duplicates?: JsonPath[] }
  | { ok: false; error: JsonError };

/**
 * Parse JSON. Large integers are preserved exactly as BigInt and decimals that
 * cannot round-trip through a double are preserved as RawNumber instead of
 * being rounded. Duplicate object keys are detected for the UI on documents up to
 * DUPLICATE_SCAN_LIMIT; larger documents get `duplicates: undefined` and the
 * caller can run the check in a background worker.
 */
export function parseJson(text: string): ParseResult {
  const lossless = needsLosslessNumbers(text);
  let value: JsonValue;
  try {
    value = lossless ? parseWithBigIntegers(text) : (JSON.parse(text) as JsonValue);
  } catch (error) {
    return { ok: false, error: normalizeError(error, text) };
  }
  if (text.length > DUPLICATE_SCAN_LIMIT) return { ok: true, value };
  const duplicates = findDuplicateKeys(text);
  return duplicates.length ? { ok: true, value, duplicates } : { ok: true, value };
}

/** Safe integers and round-tripping decimals stay numbers; everything else keeps its exact digits. */
function parseNumberLossless(raw: string): number | bigint | RawNumber {
  return parseNumberToken(raw) ?? Number(raw);
}

function parseWithBigIntegers(text: string): JsonValue {
  return parseLosslessJson(text, null, {
    parseNumber: parseNumberLossless,
    // Match JSON.parse: duplicate keys keep the last value (we report them separately).
    onDuplicateKey: (info) => info.newValue,
  }) as JsonValue;
}

export function positionFromLineCol(text: string, line: number, column: number): number {
  let currentLine = 1;
  let index = 0;
  while (currentLine < line && index < text.length) {
    const next = text.indexOf('\n', index);
    if (next < 0) return text.length;
    index = next + 1;
    currentLine++;
  }
  return Math.min(text.length, index + column - 1);
}

export function lineColFromPosition(text: string, position: number): { line: number; column: number } {
  let line = 1;
  let lastBreak = -1;
  const end = Math.min(position, text.length);
  for (let i = 0; i < end; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lastBreak = i;
    }
  }
  return { line, column: end - lastBreak };
}

function normalizeError(error: unknown, text: string): JsonError {
  const raw = error instanceof Error ? error.message : String(error);
  let position = -1;
  let line = 1;
  let column = 1;

  const lineCol = /line (\d+) column (\d+)/i.exec(raw);
  if (lineCol) {
    line = Number(lineCol[1]);
    column = Number(lineCol[2]);
    position = positionFromLineCol(text, line, column);
  } else {
    const pos = /position (\d+)/i.exec(raw);
    position = pos ? Number(pos[1]) : locateSyntaxError(text);
    const lc = lineColFromPosition(text, position);
    line = lc.line;
    column = lc.column;
  }

  return { message: cleanMessage(raw), line, column, position };
}

function cleanMessage(raw: string): string {
  let message = raw.replace(/\s*\(line \d+ column \d+\)\s*$/i, '').trim();
  // Chrome echoes the surrounding source: `Unexpected token '}', "…" is not valid JSON`
  message = message.replace(/, "[^]*" is not valid JSON$/, ' is not valid JSON');
  message = message.replace(/^JSON\.parse:\s*/i, '');
  message = message.replace(/^JSON Parse error:\s*/i, '');
  // The position is reported separately (and precisely) by the status bar.
  message = message.replace(/\s+in JSON at position \d+$/i, '');
  message = message.replace(/\s+at position \d+$/i, '');
  return message || 'Invalid JSON';
}

const isWs = (code: number) => code === 32 || code === 9 || code === 10 || code === 13;
const isDigit = (code: number) => code >= 48 && code <= 57;

/**
 * Locate the first syntax error with a tiny hand written scanner. Used only when
 * the browser's error message lacks a position (e.g. Safari). Returns the index
 * of the offending character, or the end of the document for truncated input.
 */
export function locateSyntaxError(text: string): number {
  const n = text.length;
  let i = 0;
  const openers: string[] = [];
  const empty: boolean[] = [];
  let state: 'value' | 'key' | 'colon' | 'after' = 'value';

  const skipWs = () => {
    while (i < n && isWs(text.charCodeAt(i))) i++;
  };

  const scanString = (): boolean => {
    // text[i] is the opening quote
    i++;
    while (i < n) {
      const code = text.charCodeAt(i);
      if (code === 34) {
        i++;
        return true;
      }
      if (code === 92) i += 2;
      else if (code === 10 || code === 13) return false;
      else i++;
    }
    return false;
  };

  const scanNumber = (): boolean => {
    if (text.charCodeAt(i) === 45) i++;
    if (i >= n || !isDigit(text.charCodeAt(i))) return false;
    while (i < n && isDigit(text.charCodeAt(i))) i++;
    if (i < n && text.charCodeAt(i) === 46) {
      i++;
      if (i >= n || !isDigit(text.charCodeAt(i))) return false;
      while (i < n && isDigit(text.charCodeAt(i))) i++;
    }
    if (i < n && (text.charCodeAt(i) === 101 || text.charCodeAt(i) === 69)) {
      i++;
      if (i < n && (text.charCodeAt(i) === 43 || text.charCodeAt(i) === 45)) i++;
      if (i >= n || !isDigit(text.charCodeAt(i))) return false;
      while (i < n && isDigit(text.charCodeAt(i))) i++;
    }
    if (i < n) {
      const code = text.charCodeAt(i);
      if (!isWs(code) && code !== 44 && code !== 93 && code !== 125) return false;
    }
    return true;
  };

  for (let guard = 0; ; guard++) {
    if (guard > 50_000_000) return i;
    skipWs();
    if (i >= n) return n;
    const code = text.charCodeAt(i);
    const top = openers.length ? openers[openers.length - 1] : '';

    if (state === 'value' || state === 'key') {
      const isEmptyContainer = openers.length > 0 && empty[empty.length - 1];
      if ((code === 125 || code === 93) && isEmptyContainer) {
        if ((top === '{' && code === 125) || (top === '[' && code === 93)) {
          openers.pop();
          empty.pop();
          i++;
          state = 'after';
          continue;
        }
        return i;
      }
      if (state === 'key') {
        if (code !== 34 || !scanString()) return i;
        if (openers.length) empty[empty.length - 1] = false;
        state = 'colon';
        continue;
      }
      if (code === 123) {
        openers.push('{');
        empty.push(true);
        i++;
        state = 'key';
        continue;
      }
      if (code === 91) {
        openers.push('[');
        empty.push(true);
        i++;
        state = 'value';
        continue;
      }
      if (code === 34) {
        if (!scanString()) return i;
      } else if (code === 45 || isDigit(code)) {
        if (!scanNumber()) return i;
      } else if (text.startsWith('true', i) || text.startsWith('false', i)) {
        i += 4;
      } else if (text.startsWith('null', i)) {
        i += 4;
      } else {
        return i;
      }
      if (openers.length) empty[empty.length - 1] = false;
      state = 'after';
      continue;
    }

    if (state === 'colon') {
      if (code !== 58) return i;
      i++;
      state = 'value';
      continue;
    }

    // state === 'after'
    if (code === 44) {
      if (!openers.length) return i;
      i++;
      state = top === '{' ? 'key' : 'value';
      continue;
    }
    if (code === 125 || code === 93) {
      if ((top === '{' && code === 125) || (top === '[' && code === 93)) {
        openers.pop();
        empty.pop();
        i++;
        state = 'after';
        continue;
      }
      return i;
    }
    return i;
  }
}
