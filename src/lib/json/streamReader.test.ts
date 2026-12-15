import { describe, expect, it } from 'vitest';
import { readChunksWithStallTimeout, STREAM_STALL_TIMEOUT_MS } from './streamReader';

function fakeReader(reads: Array<() => Promise<ReadableStreamReadResult<Uint8Array>>>) {
  let index = 0;
  const state = { cancelled: false };
  const reader = {
    read: () => {
      const next = reads[index++];
      if (!next) return Promise.resolve({ done: true, value: undefined });
      return next();
    },
    cancel: () => {
      state.cancelled = true;
      return Promise.resolve();
    },
  } as unknown as ReadableStreamDefaultReader<Uint8Array>;
  return { reader, state };
}

async function collect(reader: ReadableStreamDefaultReader<Uint8Array>, stallMs?: number) {
  const chunks: Uint8Array[] = [];
  for await (const chunk of readChunksWithStallTimeout(reader, stallMs)) chunks.push(chunk);
  return chunks;
}

describe('readChunksWithStallTimeout', () => {
  it('exposes a 30 second default stall timeout', () => {
    expect(STREAM_STALL_TIMEOUT_MS).toBe(30_000);
  });

  it('yields non-empty chunks and stops at done', async () => {
    const first = new Uint8Array([1, 2]);
    const { reader, state } = fakeReader([
      () => Promise.resolve({ done: false, value: first }),
      () => Promise.resolve({ done: false, value: new Uint8Array(0) }),
      () => Promise.resolve({ done: true, value: undefined }),
    ]);
    const chunks = await collect(reader, 50);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toBe(first);
    expect(state.cancelled).toBe(false);
  });

  it('fails with a clear message and cancels the stream when no data arrives', async () => {
    const { reader, state } = fakeReader([
      () => new Promise<ReadableStreamReadResult<Uint8Array>>(() => {}),
    ]);
    const iterator = readChunksWithStallTimeout(reader, 25);
    await expect(iterator.next()).rejects.toThrow(/download stalled: no data was received for 0 seconds/);
    expect(state.cancelled).toBe(true);
  });

  it('fails when the stream stalls between chunks', async () => {
    let calls = 0;
    const { reader, state } = fakeReader([
      () => Promise.resolve({ done: false, value: new Uint8Array([7]) }),
      () => {
        calls++;
        return new Promise<ReadableStreamReadResult<Uint8Array>>(() => {});
      },
    ]);
    const iterator = readChunksWithStallTimeout(reader, 25);
    const first = await iterator.next();
    expect(first.value).toEqual(new Uint8Array([7]));
    await expect(iterator.next()).rejects.toThrow(/download stalled/);
    expect(calls).toBe(1);
    expect(state.cancelled).toBe(true);
  });

  it('skips timing when stallMs is undefined', async () => {
    const { reader } = fakeReader([
      () => Promise.resolve({ done: false, value: new Uint8Array([1]) }),
      () => Promise.resolve({ done: true, value: undefined }),
    ]);
    expect(await collect(reader, undefined)).toHaveLength(1);
  });
});
