import type { JsonPath } from './types';
import { toPathString } from './types';

/** Documents up to this length get duplicate-key warnings synchronously during parsing. */
export const DUPLICATE_SCAN_LIMIT = 2_000_000;

interface DuplicateFrame {
  kind: 'object' | 'array';
  path: JsonPath;
  keys: Set<string> | null;
  expectKey: boolean;
  currentKey: string | null;
  index: number;
}

/**
 * Walk already-valid JSON text and collect paths of duplicate object keys.
 * Objects are the only construct where JSON silently loses data.
 * This module has no parser dependencies so it can run in a tiny worker.
 */
export function findDuplicateKeys(text: string, limit = 20): JsonPath[] {
  const duplicates: JsonPath[] = [];
  const stack: DuplicateFrame[] = [];
  const length = text.length;
  let i = 0;
  const isWs = (code: number) => code === 32 || code === 9 || code === 10 || code === 13;

  const readString = (): string => {
    let out = '';
    i++;
    while (i < length) {
      const ch = text[i];
      if (ch === '"') {
        i++;
        return out;
      }
      if (ch === '\\') {
        const next = text[i + 1];
        if (next === 'u') {
          out += String.fromCharCode(parseInt(text.slice(i + 2, i + 6), 16) || 0);
          i += 6;
          continue;
        }
        const escapes: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
        out += escapes[next] ?? next;
        i += 2;
        continue;
      }
      out += ch;
      i++;
    }
    return out;
  };

  const valueDone = () => {
    const top = stack[stack.length - 1];
    if (top?.kind === 'array') top.index++;
  };

  const beginValuePath = (): JsonPath => {
    const parent = stack[stack.length - 1];
    if (!parent) return [];
    if (parent.kind === 'array') return [...parent.path, parent.index++];
    return [...parent.path, parent.currentKey as string];
  };

  while (i < length) {
    const code = text.charCodeAt(i);
    if (isWs(code)) {
      i++;
      continue;
    }
    const ch = text[i];
    if (ch === '{') {
      const path = beginValuePath();
      stack.push({ kind: 'object', path, keys: new Set(), expectKey: true, currentKey: null, index: 0 });
      i++;
      continue;
    }
    if (ch === '[') {
      const path = beginValuePath();
      stack.push({ kind: 'array', path, keys: null, expectKey: false, currentKey: null, index: 0 });
      i++;
      continue;
    }
    if (ch === '}' || ch === ']') {
      stack.pop();
      i++;
      continue;
    }
    if (ch === ',') {
      const top = stack[stack.length - 1];
      if (top?.kind === 'object') top.expectKey = true;
      i++;
      continue;
    }
    if (ch === ':') {
      i++;
      continue;
    }
    if (ch === '"') {
      const string = readString();
      const top = stack[stack.length - 1];
      if (top?.kind === 'object' && top.expectKey) {
        if (top.keys?.has(string)) {
          if (duplicates.length < limit) duplicates.push([...top.path, string]);
        } else top.keys?.add(string);
        top.currentKey = string;
        top.expectKey = false;
      } else {
        valueDone();
      }
      continue;
    }
    if (ch === '-' || (code >= 48 && code <= 57)) {
      while (i < length && /[-+0-9.eE]/.test(text[i])) i++;
      valueDone();
      continue;
    }
    if (text.startsWith('true', i) || text.startsWith('false', i) || text.startsWith('null', i)) {
      i += text.startsWith('false', i) ? 5 : 4;
      valueDone();
      continue;
    }
    i++;
  }
  return duplicates;
}

export function describeDuplicate(path: JsonPath): string {
  return toPathString(path);
}
