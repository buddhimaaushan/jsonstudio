/**
 * Share documents through the URL hash. The text is gzipped with the browser's
 * CompressionStream (when available) and encoded as URL-safe base64, so nothing
 * ever leaves the user's machine.
 */

import { LIMITS } from '../limits';

const GZIP_PREFIX = 'g1.';
const RAW_PREFIX = 'r1.';

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(text: string): Uint8Array {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function compressBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') return Promise.reject(new Error('unsupported'));
  const stream = new Blob([toArrayBuffer(bytes)]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).arrayBuffer().then((buffer) => new Uint8Array(buffer));
}

function decompressBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('unsupported'));
  const stream = new Blob([toArrayBuffer(bytes)]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer().then((buffer) => new Uint8Array(buffer));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export async function encodeShare(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  try {
    return GZIP_PREFIX + bytesToBase64Url(await compressBytes(bytes));
  } catch {
    return RAW_PREFIX + bytesToBase64Url(bytes);
  }
}

export async function decodeShare(payload: string): Promise<string> {
  if (payload.length > LIMITS.sharePayloadBytes) throw new Error('The share link is too large');
  const bytes = payload.startsWith(GZIP_PREFIX)
    ? await decompressBytes(base64UrlToBytes(payload.slice(GZIP_PREFIX.length)))
    : base64UrlToBytes(payload.startsWith(RAW_PREFIX) ? payload.slice(RAW_PREFIX.length) : payload);
  if (bytes.length > LIMITS.shareDecodedBytes) throw new Error('The shared document is too large');
  return new TextDecoder().decode(bytes);
}

export function buildShareUrl(payload: string): string {
  const url = new URL(location.href);
  url.hash = `data=${payload}`;
  return url.toString();
}

export function readSharePayload(): string | null {
  const hash = location.hash.replace(/^#/, '');
  return hash.startsWith('data=') ? hash.slice(5) : null;
}

export const SHARE_SOFT_LIMIT = LIMITS.shareSoftChars;
