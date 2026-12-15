import { isRawNumber } from './rawNumber';

export interface JsonStats {
  bytes: number;
  nodes: number;
  objects: number;
  arrays: number;
  strings: number;
  numbers: number;
  booleans: number;
  nulls: number;
  keys: number;
  uniqueKeys: number;
  maxDepth: number;
  longestString: number;
  minNumber: number | null;
  maxNumber: number | null;
  bigNumbers: number;
  /** truncated when the document is enormous */
  truncated: boolean;
}

const UNIQUE_KEY_LIMIT = 50_000;

/** Count everything in one iterative pass. Pauses periodically so the UI stays responsive. */
export function* statsIter(value: unknown, bytes: number): Generator<void, JsonStats, void> {
  const stats: JsonStats = {
    bytes,
    nodes: 0,
    objects: 0,
    arrays: 0,
    strings: 0,
    numbers: 0,
    booleans: 0,
    nulls: 0,
    keys: 0,
    uniqueKeys: 0,
    maxDepth: 0,
    longestString: 0,
    minNumber: null,
    maxNumber: null,
    bigNumbers: 0,
    truncated: false,
  };
  const unique = new Set<string>();
  interface Frame {
    value: unknown[] | Record<string, unknown>;
    keys: (string | number)[];
    index: number;
    depth: number;
  }
  const stack: Frame[] = [];
  let operations = 0;

  const visit = (item: unknown, depth: number) => {
    stats.nodes++;
    if (depth > stats.maxDepth) stats.maxDepth = depth;
    if (item === null) stats.nulls++;
    else if (isRawNumber(item)) {
      // Raw decimals / huge exponents: counted as numbers, kept out of min/max (they may exceed a double).
      stats.numbers++;
      stats.bigNumbers++;
    } else {
      switch (typeof item) {
        case 'string':
          stats.strings++;
          if (item.length > stats.longestString) stats.longestString = item.length;
          break;
        case 'number':
          stats.numbers++;
          if (stats.minNumber === null || item < stats.minNumber) stats.minNumber = item;
          if (stats.maxNumber === null || item > stats.maxNumber) stats.maxNumber = item;
          break;
        case 'bigint':
          stats.numbers++;
          stats.bigNumbers++;
          break;
        case 'boolean':
          stats.booleans++;
          break;
        case 'object': {
          const keys = Array.isArray(item) ? null : Object.keys(item as Record<string, unknown>);
          if (keys) {
            stats.objects++;
            stats.keys += keys.length;
            if (unique.size < UNIQUE_KEY_LIMIT) for (const key of keys) unique.add(key);
          } else stats.arrays++;
          stack.push({ value: item as Frame['value'], keys: keys ?? (item as unknown[]).map((_, i) => i), index: 0, depth: depth + 1 });
          break;
        }
      }
    }
  };

  visit(value, 0);
  while (stack.length) {
    const frame = stack[stack.length - 1];
    if (frame.index >= frame.keys.length) {
      stack.pop();
      continue;
    }
    const key = frame.keys[frame.index++];
    visit((frame.value as Record<string | number, unknown>)[key], frame.depth);
    if (++operations % 20000 === 0) yield;
  }
  stats.uniqueKeys = unique.size;
  return stats;
}
