import type { JsonPath } from './types';
import type { DuplicateWorkerRequest, DuplicateWorkerResponse } from '../../workers/duplicates.worker';

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (duplicates: JsonPath[]) => void; reject: (error: Error) => void }>();

function destroyWorker(reason: Error): void {
  for (const entry of pending.values()) entry.reject(reason);
  pending.clear();
  worker?.terminate();
  worker = null;
}

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('../../workers/duplicates.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<DuplicateWorkerResponse>) => {
      const data = event.data;
      if (!data || typeof data.id !== 'number') return;
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      entry.resolve(Array.isArray(data.duplicates) ? data.duplicates : []);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      destroyWorker(new Error(event.message || 'The duplicate-key worker could not start'));
    };
  }
  return worker;
}

/**
 * Find duplicate object keys in a large JSON text without blocking the UI.
 * Used for documents above the synchronous scan limit.
 */
export function findDuplicateKeysInWorker(text: string, limit = 20): Promise<JsonPath[]> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    try {
      getWorker().postMessage({ id, text, limit } satisfies DuplicateWorkerRequest);
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
