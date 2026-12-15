import type { SearchOptions, SearchResult } from './search';
import type { JsonValue } from './types';
import type { SearchResponse } from '../../workers/search.worker';

interface Pending {
  resolve: (result: SearchResult) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function failAll(error: Error): void {
  for (const entry of pending.values()) {
    clearTimeout(entry.timer);
    entry.reject(error);
  }
  pending.clear();
  worker?.terminate();
  worker = null;
}

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('../../workers/search.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<SearchResponse>) => {
      const data = event.data;
      if (!data || typeof data.id !== 'number') return;
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      clearTimeout(entry.timer);
      if (data.ok) entry.resolve(data.result);
      else entry.reject(new Error(data.message));
    };
    worker.onerror = (event) => {
      event.preventDefault();
      failAll(new Error(event.message || 'Search worker failed'));
    };
  }
  return worker;
}

/**
 * Run a regex search in a Web Worker with a hard timeout. This keeps the UI
 * responsive even if a user-supplied expression backtracks catastrophically.
 */
export function searchInWorker(
  input: { text: string } | { value: JsonValue },
  options: SearchOptions,
  maxResults: number,
  timeoutMs = 10_000,
): Promise<SearchResult> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      failAll(new Error(`The search took longer than ${Math.round(timeoutMs / 1000)} seconds and was stopped. Simplify the regular expression.`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    try {
      const target = getWorker();
      if ('text' in input) target.postMessage({ id, text: input.text, options, maxResults });
      else target.postMessage({ id, value: input.value, options, maxResults });
    } catch (error) {
      pending.delete(id);
      clearTimeout(timer);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
