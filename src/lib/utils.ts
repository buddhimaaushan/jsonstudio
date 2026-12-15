/** Shared helpers: formatting, shortcuts, the event loop and files. */

export type ClassValue = string | false | null | undefined;

export function cn(...parts: ClassValue[]): string {
  return parts.filter(Boolean).join(' ');
}

export const isMac =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || '');

export const MOD_LABEL = isMac ? '⌘' : 'Ctrl';

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '–';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes;
  let unit = -1;
  do {
    value /= 1024;
    unit++;
  } while (value >= 1024 && unit < units.length - 1);
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

const numberFormat = new Intl.NumberFormat('en-US');

export function formatNumber(value: number): string {
  return numberFormat.format(value);
}

export function formatCount(value: number): string {
  if (value < 1000) return String(value);
  if (value < 1e6) return `${(value / 1e3).toFixed(value < 1e4 ? 1 : 0)}k`;
  if (value < 1e9) return `${(value / 1e6).toFixed(1)}M`;
  return `${(value / 1e9).toFixed(1)}B`;
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, wait: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const debounced = (...args: A) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
  debounced.cancel = () => clearTimeout(timer);
  debounced.flush = (...args: A) => {
    clearTimeout(timer);
    fn(...args);
  };
  return debounced;
}

export function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Run a generator in ~12ms slices, returning control to the browser between slices. */
export async function runSliced<T>(
  iterator: Generator<void, T, void>,
  shouldStop?: () => boolean,
  onProgress?: (fraction: number) => void,
): Promise<{ done: boolean; value: T | undefined }> {
  let step = iterator.next();
  while (!step.done) {
    if (shouldStop?.()) return { done: false, value: undefined };
    const start = performance.now();
    while (!step.done && performance.now() - start < 12) step = iterator.next();
    if (!step.done) {
      onProgress?.(NaN);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  return { done: true, value: step.value };
}

export function uid(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function baseName(name: string): string {
  return name.replace(/\.[^.]*$/, '');
}

export function extensionOf(name: string): string {
  const match = /\.([^.]+)$/.exec(name);
  return match ? match[1].toLowerCase() : '';
}

export function uniqueName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) return name;
  const base = baseName(name);
  const ext = name.slice(base.length);
  let index = 2;
  while (taken.has(`${base} ${index}${ext}`)) index++;
  return `${base} ${index}${ext}`;
}

/* ----------------------------- shortcuts ----------------------------- */

export type KeyboardEventLike = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>;

/** Match a `KeyboardEvent` against a combo such as `Mod+Shift+Enter`, `Alt+1` or `?`. */
export function matchShortcut(event: KeyboardEventLike, combo: string): boolean {
  const parts = combo.split('+');
  const key = parts.pop() as string;
  const wantsMod = parts.includes('Mod');
  const wantsShift = parts.includes('Shift');
  const wantsAlt = parts.includes('Alt');
  const wantsCtrl = parts.includes('Ctrl');
  const modPressed = isMac ? event.metaKey : event.ctrlKey;
  const eventKey = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const wantedKey = key.length === 1 ? key.toLowerCase() : key;
  if (eventKey !== wantedKey) {
    if (!(wantedKey === '?' && event.key === '/')) return false;
  }
  if (wantsMod !== modPressed) return false;
  if (wantsShift !== event.shiftKey) return false;
  if (wantsAlt !== event.altKey) return false;
  if (wantsCtrl && !event.ctrlKey) return false;
  if (!isMac && wantsCtrl && wantsMod) return event.ctrlKey;
  return true;
}

export function shortcutLabel(combo: string): string {
  return combo
    .split('+')
    .map((part) => (part === 'Mod' ? MOD_LABEL : part))
    .join(isMac ? '' : '+');
}

/** True when the event target is a text field, so single-key shortcuts must be ignored. */
export function isTextInput(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/* ------------------------------- files ------------------------------- */

export function downloadText(name: string, text: string, mime = 'application/json'): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function pickFile(
  accept = '.json,.json5,.txt,.yaml,.yml,.xml,.csv,.toml,application/json,text/plain',
): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file'));
    reader.readAsText(file);
  });
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export async function readClipboardText(): Promise<string | null> {
  try {
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
}

export function byteLength(text: string): number {
  // TextEncoder is linear and handles astral characters correctly.
  return new TextEncoder().encode(text).length;
}
