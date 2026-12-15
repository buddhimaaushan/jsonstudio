import { isContainer, type Container, type JsonObject, type JsonValue } from './types';
import { parseJson } from './parse';
import { containsRawNumber, isRawNumber } from './rawNumber';

export type Indent = 0 | 2 | 4 | 'tab';

export interface FormatOptions {
  indent: Indent;
  sortKeys?: 'asc' | 'desc' | false;
  escapeUnicode?: boolean;
}

export function indentString(indent: Indent): string {
  return indent === 'tab' ? '\t' : ' '.repeat(indent);
}

export function indentWidth(indent: Indent): number {
  return indent === 'tab' ? 4 : indent;
}

const escapeRe = /[\u0080-\uffff]/g;

function quote(text: string, escapeUnicode: boolean): string {
  const quoted = JSON.stringify(text);
  if (!escapeUnicode) return quoted;
  return quoted.replace(escapeRe, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
}

function primitive(value: JsonValue, escapeUnicode: boolean): string {
  // Raw decimals (and 1e400-style values) keep their exact source lexeme.
  if (isRawNumber(value)) return value.raw;
  switch (typeof value) {
    case 'string':
      return quote(value, escapeUnicode);
    case 'number':
      return Number.isFinite(value) ? String(value) : 'null';
    case 'bigint':
      return value.toString();
    case 'boolean':
      return value ? 'true' : 'false';
    default:
      return 'null';
  }
}

interface Frame {
  value: Container;
  keys: string[] | null;
  length: number;
  index: number;
  depth: number;
  isArray: boolean;
}

const naturalCompare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;

function compareKeys(a: string, b: string, natural: boolean): number {
  return natural ? naturalCompare(a, b) : a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Iterative JSON serializer. Unlike `JSON.stringify` it never overflows the call
 * stack on deeply nested data, can sort object keys and escape unicode, and can
 * be paused (it is a generator) so huge documents don't freeze the UI.
 */
export function* stringifyIter(
  value: unknown,
  options: FormatOptions,
  naturalSort = true,
): Generator<void, string, void> {
  const pretty = options.indent !== 0;
  const unit = pretty ? indentString(options.indent) : '';
  const escapeUnicode = options.escapeUnicode === true;
  const sort = options.sortKeys ?? false;
  const parts: string[] = [];
  const frames: Frame[] = [];
  let operations = 0;

  const write = (text: string) => {
    parts.push(text);
  };

  const open = (container: Container, depth: number) => {
    const isArray = Array.isArray(container);
    let keys: string[] | null = null;
    if (!isArray) {
      keys = Object.keys(container);
      if (sort) {
        keys.sort((a, b) => compareKeys(a, b, naturalSort));
        if (sort === 'desc') keys.reverse();
      }
    }
    frames.push({
      value: container,
      keys,
      length: isArray ? container.length : (keys as string[]).length,
      index: 0,
      depth,
      isArray,
    });
    write(isArray ? '[' : '{');
  };

  const close = () => {
    const frame = frames.pop() as Frame;
    if (pretty && frame.length > 0) {
      write('\n');
      write(unit.repeat(frame.depth - 1));
    }
    write(frame.isArray ? ']' : '}');
  };

  if (!isContainer(value)) return value === undefined ? 'null' : primitive(value as JsonValue, escapeUnicode);

  open(value, 1);
  while (frames.length) {
    const frame = frames[frames.length - 1];
    if (frame.index >= frame.length) {
      close();
      continue;
    }
    if (frame.index > 0) write(',');
    if (pretty) {
      write('\n');
      write(unit.repeat(frame.depth));
    }
    const key = frame.isArray ? null : (frame.keys as string[])[frame.index];
    const child = frame.isArray
      ? (frame.value as JsonValue[])[frame.index]
      : (frame.value as JsonObject)[key as string];
    frame.index++;
    if (key !== null) {
      write(quote(key, escapeUnicode));
      write(pretty ? ': ' : ':');
    }
    if (isContainer(child)) open(child, frame.depth + 1);
    else write(primitive(child as JsonValue, escapeUnicode));
    if (++operations % 16384 === 0) yield;
  }
  return parts.join('');
}

export function stringifySync(value: unknown, options: FormatOptions, naturalSort = true): string {
  const iterator = stringifyIter(value, options, naturalSort);
  let step = iterator.next();
  while (!step.done) step = iterator.next();
  return step.value;
}

export async function stringifyAsync(
  value: unknown,
  options: FormatOptions,
  naturalSort = true,
  onProgress?: (fraction: number) => void,
): Promise<string> {
  // Fast path: the native serializer is ~2x faster when it can do the job.
  // RawNumber objects cannot be emitted by JSON.stringify, so fall back when present.
  if (!options.sortKeys && !options.escapeUnicode && !containsRawNumber(value)) {
    try {
      return JSON.stringify(value, null, options.indent === 0 ? undefined : indentString(options.indent));
    } catch {
      // fall through to the iterative serializer for very deep documents
    }
  }
  const iterator = stringifyIter(value, options, naturalSort);
  let step = iterator.next();
  let slices = 0;
  while (!step.done) {
    if (++slices % 4 === 0) {
      onProgress?.(NaN);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    step = iterator.next();
  }
  return step.value;
}

/** Re-format JSON text (also sorts keys / escapes unicode when requested). */
export function reformatText(text: string, options: FormatOptions, naturalSort = true): string {
  const parsed = parseJson(text);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return stringifySync(parsed.value, options, naturalSort);
}
