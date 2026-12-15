import { findDuplicateKeys } from '../lib/json/duplicates';
import type { JsonPath } from '../lib/json/types';

export interface DuplicateWorkerRequest {
  id: number;
  text: string;
  limit?: number;
}

export interface DuplicateWorkerResponse {
  id: number;
  duplicates: JsonPath[];
}

self.onmessage = (event: MessageEvent<DuplicateWorkerRequest>) => {
  const { id, text, limit } = event.data;
  try {
    self.postMessage({ id, duplicates: findDuplicateKeys(text, limit ?? 20) } satisfies DuplicateWorkerResponse);
  } catch {
    self.postMessage({ id, duplicates: [] } satisfies DuplicateWorkerResponse);
  }
};
