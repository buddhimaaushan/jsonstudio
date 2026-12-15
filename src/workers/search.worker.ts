import { parseJson } from '../lib/json/parse';
import { searchIter, type SearchOptions, type SearchResult } from '../lib/json/search';
import type { JsonValue } from '../lib/json/types';

interface SearchRequest {
  id: number;
  /** Raw document text. Parsed inside the worker (and cached). */
  text?: string;
  /** Already-parsed value, used when the tree has unsynchronized edits. */
  value?: JsonValue;
  options: SearchOptions;
  maxResults: number;
}

export type SearchResponse =
  | { id: number; ok: true; result: SearchResult }
  | { id: number; ok: false; message: string };

let cachedText: string | null = null;
let cachedValue: JsonValue | null = null;

function resolveValue(request: SearchRequest): JsonValue {
  if (request.value !== undefined) return request.value;
  const text = request.text ?? '';
  if (cachedText === text && cachedValue !== null) return cachedValue;
  const parsed = parseJson(text);
  if (!parsed.ok) throw new Error(parsed.error.message);
  cachedText = text;
  cachedValue = parsed.value;
  return parsed.value;
}

function drain(iterator: Generator<void, SearchResult, void>): SearchResult {
  let step = iterator.next();
  while (!step.done) step = iterator.next();
  return step.value;
}

self.onmessage = (event: MessageEvent<SearchRequest>) => {
  const { id, options, maxResults } = event.data;
  try {
    const value = resolveValue(event.data);
    const result = drain(searchIter(value, options, maxResults));
    self.postMessage({ id, ok: true, result } satisfies SearchResponse);
  } catch (error) {
    self.postMessage({ id, ok: false, message: error instanceof Error ? error.message : String(error) } satisfies SearchResponse);
  }
};
