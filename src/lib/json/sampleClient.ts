let worker: Worker | null = null;

/**
 * Generate the 100k-record sample in a worker. Falls back to the main thread
 * (with a progress overlay from the caller) if workers are unavailable.
 */
export function generateSampleInWorker(timeoutMs = 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      worker = new Worker(new URL('../../workers/sample.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      void import('./generateLargeSample').then(({ generateLargeDataset }) => resolve(generateLargeDataset()));
      return;
    }
    const current = worker;
    const timer = setTimeout(() => {
      current.terminate();
      worker = null;
      reject(new Error('Sample generation timed out'));
    }, timeoutMs);
    current.onmessage = (event: MessageEvent<{ ok: boolean; text?: string; message?: string }>) => {
      clearTimeout(timer);
      current.terminate();
      worker = null;
      if (event.data.ok && typeof event.data.text === 'string') resolve(event.data.text);
      else reject(new Error(event.data.message ?? 'Sample generation failed'));
    };
    current.onerror = (event) => {
      clearTimeout(timer);
      current.terminate();
      worker = null;
      reject(new Error(event.message || 'Sample worker failed'));
    };
    current.postMessage('generate');
  });
}
