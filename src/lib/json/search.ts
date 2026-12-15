import type { JsonPath, JsonType } from './types';
import { getType, previewValue } from './types';
import { isRawNumber } from './rawNumber';

export type SearchScope = 'all' | 'values' | 'keys';

export interface SearchOptions {
  query: string;
  regex: boolean;
  caseSensitive: boolean;
  scope: SearchScope;
}

export interface SearchMatch {
  path: JsonPath;
  keyMatch: boolean;
  valueMatch: boolean;
  type: JsonType;
  /** the original text that matched (value or key), used for highlighting */
  matchedText: string;
  preview: string;
}

export interface SearchResult {
  matches: SearchMatch[];
  /** Document-order paths of every node that is a match or has a matching descendant (for filter mode). */
  included: JsonPath[];
  truncated: boolean;
}

export type Matcher = (text: string) => boolean;

export function createMatcher(options: SearchOptions): Matcher | { error: string } {
  if (!options.query) return () => false;
  if (options.regex) {
    let source = options.query;
    let flags = options.caseSensitive ? '' : 'i';
    if (source.length > 1 && source.startsWith('/') && source.lastIndexOf('/') > 0) {
      const last = source.lastIndexOf('/');
      flags = source.slice(last + 1).replace(/[gy]/g, '');
      if (!/^[dgimsuvy]*$/.test(flags)) return { error: `Unknown regular expression flags "${flags}"` };
      source = source.slice(1, last);
    }
    try {
      const expression = new RegExp(source, flags);
      return (text) => {
        expression.lastIndex = 0;
        return expression.test(text);
      };
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Invalid regular expression' };
    }
  }
  const needle = options.caseSensitive ? options.query : options.query.toLowerCase();
  if (options.caseSensitive) return (text) => text.includes(needle);
  return (text) => text.toLowerCase().includes(needle);
}

/**
 * Iterative, pausable search across the whole document. Produces the list of matches
 * plus the set of nodes to keep visible in "filter" mode.
 */
export function* searchIter(value: unknown, options: SearchOptions, maxResults: number): Generator<void, SearchResult, void> {
  const result: SearchResult = { matches: [], included: [], truncated: false };
  const built = createMatcher(options);
  if (typeof built !== 'function') return result;
  const matcher = built;
  const checkKeys = options.scope !== 'values';
  const checkValues = options.scope !== 'keys';

  interface Frame {
    value: unknown[] | Record<string, unknown>;
    keys: (string | number)[];
    index: number;
    path: JsonPath;
    out: JsonPath[];
    hasMatch: boolean;
  }

  const leafText = (item: unknown): string => (item === null ? 'null' : typeof item === 'string' ? item : isRawNumber(item) ? item.raw : String(item));
  const leafMatches = (item: unknown): string | null => {
    if (!checkValues) return null;
    const text = leafText(item);
    return matcher(text) ? text : null;
  };

  const stack: Frame[] = [];
  let operations = 0;
  const truncatedResult = (): SearchResult => ({ ...result, truncated: true });

  if (value === null || typeof value !== 'object' || isRawNumber(value)) {
    if (leafMatches(value) !== null) {
      result.matches.push({ path: [], keyMatch: false, valueMatch: true, type: getType(value), matchedText: leafText(value), preview: previewValue(value) });
      result.included.push([]);
    }
    return result;
  }

  const root: Frame = {
    value: value as Frame['value'],
    keys: Array.isArray(value) ? Array.from({ length: value.length }, (_, i) => i) : Object.keys(value as Record<string, unknown>),
    index: 0,
    path: [],
    out: [],
    hasMatch: false,
  };
  stack.push(root);

  while (stack.length) {
    const frame = stack[stack.length - 1];
    if (frame.index >= frame.keys.length) {
      stack.pop();
      const parent = stack[stack.length - 1];
      if (parent && frame.hasMatch) {
        parent.out.push(frame.path);
        for (const path of frame.out) parent.out.push(path);
        parent.hasMatch = true;
      }
      continue;
    }
    const key = frame.keys[frame.index++];
    const item = (frame.value as Record<string | number, unknown>)[key];
    const keyHit = checkKeys && typeof key === 'string' && matcher(key);

    if (item !== null && typeof item === 'object' && !isRawNumber(item)) {
      const path = frame.path.concat(key);
      const child: Frame = {
        value: item as Frame['value'],
        keys: Array.isArray(item)
          ? Array.from({ length: item.length }, (_, i) => i)
          : Object.keys(item as Record<string, unknown>),
        index: 0,
        path,
        out: [],
        hasMatch: keyHit,
      };
      if (keyHit) {
        result.matches.push({ path, keyMatch: true, valueMatch: false, type: getType(item), matchedText: key, preview: previewValue(item) });
        if (result.matches.length >= maxResults) return truncatedResult();
      }
      stack.push(child);
    } else {
      const hit = leafMatches(item);
      if (hit !== null || keyHit) {
        const path = frame.path.concat(key);
        result.matches.push({
          path,
          keyMatch: keyHit,
          valueMatch: hit !== null,
          type: getType(item),
          matchedText: hit ?? (key as string),
          preview: previewValue(item),
        });
        frame.out.push(path);
        frame.hasMatch = true;
        if (result.matches.length >= maxResults) return truncatedResult();
      }
    }
    if (++operations % 20000 === 0) yield;
  }

  result.included = [[]];
  for (const path of root.out) result.included.push(path);
  return result;
}
