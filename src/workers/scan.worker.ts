import { JsonScanError, StreamingJsonScanner, type StreamScanStats } from '../lib/json/streamScanner';
import { readChunksWithStallTimeout, STREAM_STALL_TIMEOUT_MS } from '../lib/json/streamReader';

export interface ScanStats extends StreamScanStats {
  elapsedMs: number;
}

export type ScanSource = { kind: 'file'; file: File } | { kind: 'url'; url: string };

export type ScanMessage =
  | { type: 'progress'; bytes: number; total: number }
  | { type: 'done'; valid: true; stats: ScanStats }
  | { type: 'done'; valid: false; message: string; bytes: number; stats: ScanStats };

interface OpenedStream {
  reader: ReadableStreamDefaultReader<Uint8Array>;
  total: number;
}

/** Opens a byte stream for a local file or a remote URL (with a 30 s connect timeout). */
async function openStream(source: ScanSource): Promise<OpenedStream> {
  if (source.kind === 'file') {
    return { reader: source.file.stream().getReader(), total: source.file.size };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  let response: Response;
  try {
    response = await fetch(source.url, { signal: controller.signal });
  } catch (error) {
    clearTimeout(timer);
    if ((error as Error).name === 'AbortError') throw new Error('The request timed out after 30 seconds');
    throw new Error('Could not download the URL. Check the address, your connection, or whether the server allows cross-origin (CORS) requests.');
  }
  clearTimeout(timer);
  if (!response.ok) throw new Error(`The server responded with status ${response.status}`);
  if (!response.body) throw new Error('The response has no body');
  const total = Number(response.headers.get('content-length') ?? 0);
  return { reader: response.body.getReader(), total: Number.isFinite(total) ? total : 0 };
}

/** Streams a File or URL through the byte-level scanner, validating and counting without building objects. */
async function scan(source: ScanSource): Promise<void> {
  let total = source.kind === 'file' ? source.file.size : 0;
  let bytes = 0;
  const started = performance.now();
  let lastProgress = 0;
  const scanner = new StreamingJsonScanner();

  const snapshot = (): ScanStats => ({ ...scanner.stats(), elapsedMs: Math.round(performance.now() - started) });
  const fail = (message: string, offset = bytes): void => {
    self.postMessage({ type: 'done', valid: false, message, bytes: offset, stats: snapshot() } satisfies ScanMessage);
  };

  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  try {
    const opened = await openStream(source);
    reader = opened.reader;
    total = opened.total;
    // Remote streams get an inactivity timeout per chunk; local files cannot stall.
    const stallMs = source.kind === 'url' ? STREAM_STALL_TIMEOUT_MS : undefined;
    for await (const value of readChunksWithStallTimeout(opened.reader, stallMs)) {
      scanner.write(value);
      bytes += value.byteLength;
      if (bytes - lastProgress > 8 * 1024 * 1024) {
        lastProgress = bytes;
        self.postMessage({ type: 'progress', bytes, total } satisfies ScanMessage);
      }
    }
    scanner.end();
    self.postMessage({ type: 'progress', bytes, total: total || bytes } satisfies ScanMessage);
    self.postMessage({ type: 'done', valid: true, stats: snapshot() } satisfies ScanMessage);
  } catch (error) {
    await reader?.cancel().catch(() => undefined);
    if (error instanceof JsonScanError) fail(error.message, error.offset);
    else fail(error instanceof Error ? error.message : String(error));
  }
}

self.onmessage = (event: MessageEvent<ScanSource>) => {
  void scan(event.data);
};
