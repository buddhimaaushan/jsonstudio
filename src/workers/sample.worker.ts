import { generateLargeDataset } from '../lib/json/generateLargeSample';

/** Generates the built-in 100,000-record sample off the main thread. */
self.onmessage = () => {
  try {
    self.postMessage({ ok: true, text: generateLargeDataset() });
  } catch (error) {
    self.postMessage({ ok: false, message: error instanceof Error ? error.message : String(error) });
  }
};
