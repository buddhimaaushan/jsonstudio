/**
 * Structural JSON diff.
 *
 * Unlike a line diff, this compares parsed values: object key order is ignored,
 * numbers are compared semantically (1 === 1.0), and values that appear under a
 * different path are reported as moved instead of a separate removal + addition.
 */

export type StructDiffKind = 'add' | 'remove' | 'change' | 'move';

export interface StructDiffRow {
  kind: StructDiffKind;
  /** Path in the right-hand document (or the left-hand one for removals). */
  path: string;
  /** Previous path for moved values. */
  from?: string;
  text: string;
}

export interface StructDiffResult {
  rows: StructDiffRow[];
  added: number;
  removed: number;
  changed: number;
  moved: number;
  /** True when the number of differences exceeded maxRows and recording stopped. */
  truncated: boolean;
}

export interface StructDiffOptions {
  maxRows?: number;
  /** Maximum length of a value preview inside a row. */
  previewLength?: number;
}

import { canonicalDecimal, isNumericValue, isRawNumber, numericText } from './rawNumber';

const DEFAULT_MAX_ROWS = 20_000;
const DEFAULT_PREVIEW = 72;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !isRawNumber(value);
}

function hasOwn(object: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

/** Order-insensitive deep equality. Numbers are compared by their exact decimal value. */
export function deepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (isNumericValue(left) || isNumericValue(right)) {
    if (!isNumericValue(left) || !isNumericValue(right)) return false;
    const a = canonicalDecimal(numericText(left));
    const b = canonicalDecimal(numericText(right));
    return a !== null && a === b;
  }
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index++) if (!deepEqual(left[index], right[index])) return false;
    return true;
  }
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!hasOwn(b, key) || !deepEqual(a[key], b[key])) return false;
  }
  return true;
}

/** Serialize a value like JSON, keeping BigInt literals unquoted. */
function serialize(value: unknown, depth = 0): string {
  if (value === null) return 'null';
  if (isRawNumber(value)) return value.raw;
  switch (typeof value) {
    case 'bigint':
      return value.toString();
    case 'number':
    case 'boolean':
      return String(value);
    case 'string':
      return JSON.stringify(value);
    case 'object': {
      if (depth > 40) return '…';
      if (Array.isArray(value)) {
        return `[${value.map((item) => serialize(item, depth + 1)).join(',')}]`;
      }
      const entries = Object.entries(value as Record<string, unknown>);
      return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${serialize(item, depth + 1)}`).join(',')}}`;
    }
    default:
      return String(value);
  }
}

export function previewValue(value: unknown, maxLength = DEFAULT_PREVIEW): string {
  const text = serialize(value);
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

/** Format a path as `$`, `$.user.name`, `$.tags[0]`, `$["weird key"]`. */
export function formatPath(segments: ReadonlyArray<string | number>): string {
  let path = '$';
  for (const segment of segments) {
    if (typeof segment === 'number') path += `[${segment}]`;
    else if (/^[A-Za-z_$][\w$]*$/.test(segment)) path += `.${segment}`;
    else path += `[${JSON.stringify(segment)}]`;
  }
  return path;
}

interface Candidate {
  path: string;
  value: unknown;
  rowIndex: number;
}

interface MutableRow {
  kind: StructDiffKind;
  path: string;
  from?: string;
  before?: unknown;
  after?: unknown;
  value?: unknown;
  skip?: boolean;
}

export function diffJson(left: unknown, right: unknown, options: StructDiffOptions = {}): StructDiffResult {
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS;
  const previewLength = options.previewLength ?? DEFAULT_PREVIEW;
  const rows: MutableRow[] = [];
  const removed: Candidate[] = [];
  const added: Candidate[] = [];
  let truncated = false;

  const full = () => rows.length >= maxRows;

  const emitAdd = (value: unknown, path: ReadonlyArray<string | number>): void => {
    const row: MutableRow = { kind: 'add', path: formatPath(path), value };
    rows.push(row);
    added.push({ path: row.path, value, rowIndex: rows.length - 1 });
  };

  const emitRemove = (value: unknown, path: ReadonlyArray<string | number>): void => {
    const row: MutableRow = { kind: 'remove', path: formatPath(path), value };
    rows.push(row);
    removed.push({ path: row.path, value, rowIndex: rows.length - 1 });
  };

  /**
   * Small added/removed containers are expanded into leaf rows: this is more
   * informative than one summary line, and lets a value that reappears under a
   * new path be recognised as moved. Empty or large containers stay a single row.
   */
  const EXPAND_LEAVES = 24;
  const EXPAND_DEPTH = 24;

  const countLeaves = (value: unknown, limit: number): number => {
    if (!isPlainObject(value) && !Array.isArray(value)) return 1;
    const children = Array.isArray(value) ? value : Object.values(value);
    if (children.length === 0) return 1;
    let count = 0;
    const stack: unknown[] = [...children];
    while (stack.length) {
      const item = stack.pop();
      if (isPlainObject(item)) {
        const values = Object.values(item);
        if (values.length === 0) count++;
        else stack.push(...values);
      } else if (Array.isArray(item)) {
        if (item.length === 0) count++;
        else stack.push(...item);
      } else count++;
      if (count > limit) return count;
    }
    return count;
  };

  const expandable = (value: unknown): boolean => {
    const container = isPlainObject(value) || Array.isArray(value);
    if (!container) return false;
    const children = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>);
    if (children.length === 0) return false;
    return countLeaves(value, EXPAND_LEAVES) <= EXPAND_LEAVES;
  };

  const emitAddedTree = (value: unknown, path: ReadonlyArray<string | number>, depth: number): void => {
    if (full()) {
      truncated = true;
      return;
    }
    if (depth >= EXPAND_DEPTH || !expandable(value)) {
      emitAdd(value, path);
      return;
    }
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index++) emitAddedTree(value[index], [...path, index], depth + 1);
      return;
    }
    const object = value as Record<string, unknown>;
    for (const key of Object.keys(object).sort()) emitAddedTree(object[key], [...path, key], depth + 1);
  };

  const emitRemovedTree = (value: unknown, path: ReadonlyArray<string | number>, depth: number): void => {
    if (full()) {
      truncated = true;
      return;
    }
    if (depth >= EXPAND_DEPTH || !expandable(value)) {
      emitRemove(value, path);
      return;
    }
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index++) emitRemovedTree(value[index], [...path, index], depth + 1);
      return;
    }
    const object = value as Record<string, unknown>;
    for (const key of Object.keys(object).sort()) emitRemovedTree(object[key], [...path, key], depth + 1);
  };

  /** Index-by-index diff, used for very large arrays where an LCS table would be too costly. */
  const diffArrayByIndex = (a: unknown[], b: unknown[], path: ReadonlyArray<string | number>): void => {
    const length = Math.max(a.length, b.length);
    for (let index = 0; index < length; index++) {
      if (full()) {
        truncated = true;
        return;
      }
      const childPath = [...path, index];
      if (index >= a.length) emitAdd(b[index], childPath);
      else if (index >= b.length) emitRemove(a[index], childPath);
      else diffValues(a[index], b[index], childPath);
    }
  };

  const diffValues = (a: unknown, b: unknown, path: ReadonlyArray<string | number>): void => {
    if (full()) {
      truncated = true;
      return;
    }
    if (deepEqual(a, b)) return;

    if (isPlainObject(a) && isPlainObject(b)) {
      const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
      for (const key of keys) {
        if (full()) {
          truncated = true;
          return;
        }
        const hasA = hasOwn(a, key);
        const hasB = hasOwn(b, key);
        const childPath = [...path, key];
        if (!hasA) emitAddedTree(b[key], childPath, 0);
        else if (!hasB) emitRemovedTree(a[key], childPath, 0);
        else diffValues(a[key], b[key], childPath);
      }
      return;
    }

    if (Array.isArray(a) && Array.isArray(b)) {
      const n = a.length;
      const m = b.length;
      // LCS alignment keeps insertions/removals and reordered items meaningful.
      if (n * m > 100_000) {
        diffArrayByIndex(a, b, path);
        return;
      }
      if (n === 0) {
        for (let j = 0; j < m; j++) {
          if (full()) {
            truncated = true;
            return;
          }
          emitAddedTree(b[j], [...path, j], 0);
        }
        return;
      }
      if (m === 0) {
        for (let i = 0; i < n; i++) {
          if (full()) {
            truncated = true;
            return;
          }
          emitRemovedTree(a[i], [...path, i], 0);
        }
        return;
      }
      const width = m + 1;
      const table = new Uint32Array((n + 1) * width);
      for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
          table[i * width + j] = deepEqual(a[i], b[j])
            ? table[(i + 1) * width + j + 1] + 1
            : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
        }
      }
      let i = 0;
      let j = 0;
      while (i < n && j < m) {
        if (full()) {
          truncated = true;
          return;
        }
        if (deepEqual(a[i], b[j])) {
          diffValues(a[i], b[j], [...path, j]);
          i++;
          j++;
        } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
          emitRemovedTree(a[i], [...path, i], 0);
          i++;
        } else {
          emitAddedTree(b[j], [...path, j], 0);
          j++;
        }
      }
      while (i < n) {
        if (full()) {
          truncated = true;
          return;
        }
        emitRemovedTree(a[i], [...path, i], 0);
        i++;
      }
      while (j < m) {
        if (full()) {
          truncated = true;
          return;
        }
        emitAddedTree(b[j], [...path, j], 0);
        j++;
      }
      return;
    }

    rows.push({ kind: 'change', path: formatPath(path), before: a, after: b });
  };

  diffValues(left, right, []);

  // Pair removals with additions of deeply equal values at another path: moves.
  if (!truncated && removed.length > 0 && added.length > 0) {
    const usedAdded = new Set<number>();
    for (const gone of removed) {
      const match = added.find((candidate) => !usedAdded.has(candidate.rowIndex) && deepEqual(gone.value, candidate.value));
      if (!match) continue;
      usedAdded.add(match.rowIndex);
      rows[gone.rowIndex].skip = true;
      const target = rows[match.rowIndex];
      target.kind = 'move';
      target.from = gone.path;
    }
  }

  const result: StructDiffRow[] = [];
  let addedCount = 0;
  let removedCount = 0;
  let changedCount = 0;
  let movedCount = 0;

  for (const row of rows) {
    if (row.skip) continue;
    if (row.kind === 'add') {
      addedCount++;
      result.push({ kind: 'add', path: row.path, text: `+ ${row.path}: ${previewValue(row.value, previewLength)}` });
    } else if (row.kind === 'remove') {
      removedCount++;
      result.push({ kind: 'remove', path: row.path, text: `- ${row.path}: ${previewValue(row.value, previewLength)}` });
    } else if (row.kind === 'change') {
      changedCount++;
      result.push({
        kind: 'change',
        path: row.path,
        text: `~ ${row.path}: ${previewValue(row.before, previewLength)} → ${previewValue(row.after, previewLength)}`,
      });
    } else {
      movedCount++;
      result.push({
        kind: 'move',
        path: row.path,
        from: row.from,
        text: `⇄ ${row.path}: moved from ${row.from} · ${previewValue(row.value, previewLength)}`,
      });
    }
  }

  return { rows: result, added: addedCount, removed: removedCount, changed: changedCount, moved: movedCount, truncated };
}
