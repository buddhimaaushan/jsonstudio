/** Maximum time a remote stream may go without delivering any data before it is abandoned. */
export const STREAM_STALL_TIMEOUT_MS = 30_000;

/**
 * Iterate the chunks of a byte stream, failing when no chunk arrives for
 * `stallMs` milliseconds. On a stall the reader is cancelled so the underlying
 * connection is released. Pass `undefined` (or 0) to disable the stall timer
 * (used for local File streams, which never stall).
 */
export async function* readChunksWithStallTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  stallMs: number | undefined = STREAM_STALL_TIMEOUT_MS,
): AsyncGenerator<Uint8Array, void, void> {
  if (stallMs === undefined || stallMs <= 0) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value && value.byteLength > 0) yield value;
    }
  }
  for (;;) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const readPromise = reader.read();
    const timeoutPromise = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), stallMs);
    });
    let result: ReadableStreamReadResult<Uint8Array> | 'timeout';
    try {
      result = await Promise.race([readPromise, timeoutPromise]);
    } finally {
      clearTimeout(timer);
    }
    if (result === 'timeout') {
      // The pending read settles (usually with {done: true}) after cancel(); swallow any rejection.
      readPromise.catch(() => undefined);
      await reader.cancel().catch(() => undefined);
      throw new Error(`The download stalled: no data was received for ${Math.round(stallMs / 1000)} seconds`);
    }
    if (result.done) return;
    if (result.value && result.value.byteLength > 0) yield result.value;
  }
}
