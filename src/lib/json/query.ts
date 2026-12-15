import type { JsonPath } from './types';
import { parsePointer } from './types';
import { toNativeNumbers } from './rawNumber';

export type QueryLanguage = 'jsonpath' | 'jmespath' | 'javascript';

export interface QueryLanguageDef {
  id: QueryLanguage;
  label: string;
  placeholder: string;
  supportsPaths: boolean;
  hint: string;
  examples: string[];
}

export const queryLanguages: QueryLanguageDef[] = [
  {
    id: 'jsonpath',
    label: 'JSONPath',
    placeholder: '$.store.book[?(@.price < 10)].title',
    supportsPaths: true,
    hint: 'Paths can be revealed in the tree view.',
    examples: ['$..author', '$.store.book[?(@.price < 10)]', "$['store']['book'][0]", '$..*[?(@.isbn)]', '$.store.book.length'],
  },
  {
    id: 'jmespath',
    label: 'JMESPath',
    placeholder: 'store.book[?price < `10`].title',
    supportsPaths: false,
    hint: 'Returns values only.',
    examples: ['store.book[?price < `10`].title', 'keys(store)', 'length(store.book)', 'store.book[] | [0]', 'sum(values(numbers))'],
  },
  {
    id: 'javascript',
    label: 'JavaScript',
    placeholder: 'json.store.book.filter(b => b.price < 10).map(b => b.title)',
    supportsPaths: false,
    hint: 'Runs locally in your browser. The document is available as json and $.',
    examples: ['Object.keys(json)', 'json.store.book.filter(b => b.price < 10)', '$.store.book.map(b => b.title)', 'JSON.stringify(json).length'],
  },
];

export interface QueryResult {
  values: unknown[];
  /** JSONPath only: the path of every result, aligned with `values`. */
  paths: JsonPath[] | null;
  /** Milliseconds spent evaluating. */
  elapsed: number;
  /** True when more results existed than the safety limit allows. */
  truncated: boolean;
}

export const QUERY_RESULT_LIMIT = 50_000;

/** Evaluate a query. The query engines are loaded lazily on first use. */
export async function runQuery(value: unknown, language: QueryLanguage, expression: string): Promise<QueryResult> {
  const trimmed = expression.trim();
  const started = performance.now();
  if (!trimmed) return { values: [], paths: null, elapsed: 0, truncated: false };
  // Query engines do arithmetic/comparisons with native numbers; raw decimals are approximated there.
  const target = toNativeNumbers(value);

  if (language === 'jsonpath') {
    const { JSONPath } = await import('jsonpath-plus');
    const raw = JSONPath({ path: trimmed, json: target as object, resultType: 'all' }) as Array<{
      path: (string | number)[] | string;
      pointer?: string;
      value: unknown;
    }>;
    const values: unknown[] = [];
    const paths: JsonPath[] = [];
    for (const item of raw.slice(0, QUERY_RESULT_LIMIT)) {
      values.push(item.value);
      const path = typeof item.pointer === 'string' ? parsePointer(item.pointer) ?? [] : normalizePath(item.path);
      paths.push(normalizeArraySegments(path));
    }
    return { values, paths, elapsed: performance.now() - started, truncated: raw.length > QUERY_RESULT_LIMIT };
  }

  if (language === 'jmespath') {
    const module = await import('jmespath');
    const jmespath = (module.default ?? module) as { search: (data: unknown, expression: string) => unknown };
    const result = jmespath.search(target, trimmed);
    const all = Array.isArray(result) ? result : [result];
    return { values: all.slice(0, QUERY_RESULT_LIMIT), paths: null, elapsed: performance.now() - started, truncated: all.length > QUERY_RESULT_LIMIT };
  }

  const fn = new Function('json', '$', `"use strict";\n${/\breturn\b/.test(trimmed) ? trimmed : `return (${trimmed});`}`);
  const result = fn(target, target) as unknown;
  const all = Array.isArray(result) ? result : [result];
  return { values: all.slice(0, QUERY_RESULT_LIMIT), paths: null, elapsed: performance.now() - started, truncated: all.length > QUERY_RESULT_LIMIT };
}

function normalizeArraySegments(path: JsonPath): JsonPath {
  return path.map((segment) => (typeof segment === 'string' && /^\d+$/.test(segment) ? Number(segment) : segment));
}

function normalizePath(segments: (string | number)[] | string): JsonPath {
  if (typeof segments === 'string') {
    const fromPointer = parsePointer(segments);
    if (fromPointer) return fromPointer;
    // Bracket syntax: $['store']['book'][0]['title']
    const path: JsonPath = [];
    const pattern = /\[(?:'([^']*)'|"([^"]*)"|(\d+))\]|\.([A-Za-z_$][\w$]*)/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(segments))) {
      if (match[3] !== undefined) path.push(Number(match[3]));
      else path.push((match[1] ?? match[2] ?? match[4]) as string);
    }
    return path;
  }
  const path: JsonPath = [];
  for (const segment of segments) {
    if (segment === '$') continue;
    if (typeof segment === 'number') {
      path.push(segment);
      continue;
    }
    const unquoted = /^'(.*)'$/.test(segment) ? segment.slice(1, -1) : /^"(.*)"$/.test(segment) ? segment.slice(1, -1) : segment;
    path.push(unquoted);
  }
  return path;
}
