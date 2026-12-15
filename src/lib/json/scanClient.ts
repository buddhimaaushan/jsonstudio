import type { ScanMessage, ScanSource, ScanStats } from '../../workers/scan.worker';

export interface ScanResult {
  valid: boolean;
  stats: ScanStats;
  message?: string;
  bytes?: number;
}

export interface ScanOptions {
  onProgress?: (bytes: number, total: number) => void;
  signal?: AbortSignal;
}

/**
 * Validate and profile a large File or remote URL by streaming it through a worker.
 * No full object model is created, so memory stays close to the scanner's.
 */
export function scanJsonSource(source: ScanSource, options: ScanOptions = {}): Promise<ScanResult> {
  return new Promise((resolve, reject) => {
    let worker: Worker | null = null;
    const abort = () => {
      worker?.terminate();
      worker = null;
      reject(new DOMException('Scan cancelled', 'AbortError'));
    };
    if (options.signal?.aborted) {
      abort();
      return;
    }
    try {
      worker = new Worker(new URL('../../workers/scan.worker.ts', import.meta.url), { type: 'module' });
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    const current = worker;
    const cleanup = () => {
      options.signal?.removeEventListener('abort', abort);
      current.terminate();
      worker = null;
    };
    options.signal?.addEventListener('abort', abort, { once: true });
    current.onmessage = (event: MessageEvent<ScanMessage>) => {
      const message = event.data;
      if (message.type === 'progress') {
        options.onProgress?.(message.bytes, message.total);
        return;
      }
      cleanup();
      if (message.valid) resolve({ valid: true, stats: message.stats });
      else resolve({ valid: false, stats: message.stats, message: message.message, bytes: message.bytes });
    };
    current.onerror = (event) => {
      cleanup();
      reject(new Error(event.message || 'The JSON scanner failed'));
    };
    current.postMessage(source);
  });
}
