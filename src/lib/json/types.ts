import { isRawNumber, type RawNumber } from './rawNumber';

export type JsonType = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';
export type JsonPrimitive = string | number | boolean | null | bigint | RawNumber;
export type JsonObject = { [key: string]: JsonValue };
export type JsonValue = JsonPrimitive | JsonValue[] | JsonObject;
export type Container = JsonValue[] | JsonObject;
export type PathSegment = string | number;
export type JsonPath = PathSegment[];

export function getType(value: unknown): JsonType {
  if (value === null) return 'null';
  if (isRawNumber(value)) return 'number';
  switch (typeof value) {
    case 'string':
      return 'string';
    case 'number':
      return 'number';
    case 'bigint':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'object':
      return Array.isArray(value) ? 'array' : 'object';
    default:
      return 'null';
  }
}

/** Arrays and plain objects hold children; RawNumber is a primitive despite being an object. */
export function isContainer(value: unknown): value is Container {
  return value !== null && typeof value === 'object' && !isRawNumber(value);
}

export function isContainerType(type: JsonType): boolean {
  return type === 'object' || type === 'array';
}

export function childCount(value: Container): number {
  return Array.isArray(value) ? value.length : Object.keys(value).length;
}

export function getValueAt(root: unknown, path: JsonPath): unknown {
  let cur: unknown = root;
  for (const segment of path) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string | number, unknown>)[segment];
  }
  return cur;
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** Render a path as a JSONPath expression: `$.items[0].name`. */
export function toPathString(path: JsonPath): string {
  let out = '$';
  for (const segment of path) {
    if (typeof segment === 'number') out += `[${segment}]`;
    else if (IDENTIFIER.test(segment)) out += `.${segment}`;
    else out += `[${JSON.stringify(segment)}]`;
  }
  return out;
}

/** Render a path as a RFC 6901 JSON Pointer: `/items/0/name`. */
export function toPointer(path: JsonPath): string {
  let out = '';
  for (const segment of path) out += '/' + String(segment).replace(/~/g, '~0').replace(/\//g, '~1');
  return out;
}

export function parsePointer(pointer: string): JsonPath | null {
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) return null;
  return pointer
    .slice(1)
    .split('/')
    .map((raw) => raw.replace(/~1/g, '/').replace(/~0/g, '~'));
}

/**
 * Structural deep clone that preserves lossless primitives (RawNumber instances
 * are immutable and shared; bigint values are copied by value). Iterative so very
 * deep documents cannot overflow the call stack.
 */
export function deepClone<T>(value: T): T {
  if (value === null || typeof value !== 'object' || isRawNumber(value)) return value;
  const root: unknown = Array.isArray(value) ? [] : {};
  const stack: Array<{ source: Record<string, unknown> | unknown[]; target: Record<string, unknown> | unknown[] }> = [
    { source: value as Record<string, unknown> | unknown[], target: root as Record<string, unknown> | unknown[] },
  ];
  const copy = (item: unknown): unknown => {
    if (item === null || typeof item !== 'object' || isRawNumber(item)) return item;
    const target: unknown = Array.isArray(item) ? [] : {};
    stack.push({ source: item as Record<string, unknown> | unknown[], target: target as Record<string, unknown> | unknown[] });
    return target;
  };
  while (stack.length) {
    const { source, target } = stack.pop() as (typeof stack)[number];
    if (Array.isArray(source)) {
      const out = target as unknown[];
      for (let index = 0; index < source.length; index++) out[index] = copy(source[index]);
    } else {
      const out = target as Record<string, unknown>;
      for (const key of Object.keys(source)) out[key] = copy(source[key]);
    }
  }
  return root as T;
}

const PREVIEW_MAX_DEPTH = 64;

/**
 * JSON-like serializer used for previews and cells. Unlike JSON.stringify it keeps
 * RawNumber (exact digits) and bigint intact, never calls RawNumber.toJSON, never
 * throws on bigints, and can stop as soon as `maxLength` characters were produced
 * (so previewing a match inside a huge object stays cheap).
 */
export function serializeJsonLike(value: unknown, maxLength = Infinity): { text: string; truncated: boolean } {
  const parts: string[] = [];
  let length = 0;
  let truncated = false;
  const emit = (text: string): boolean => {
    if (truncated) return false;
    if (length + text.length > maxLength) {
      const room = maxLength - length;
      if (room > 0) {
        parts.push(text.slice(0, room));
        length += room;
      }
      truncated = true;
      return false;
    }
    parts.push(text);
    length += text.length;
    return true;
  };
  const write = (item: unknown, depth: number): void => {
    if (truncated) return;
    if (item === null) {
      emit('null');
      return;
    }
    if (isRawNumber(item)) {
      emit(item.raw);
      return;
    }
    switch (typeof item) {
      case 'string':
        emit(JSON.stringify(item));
        return;
      case 'number':
        emit(Number.isFinite(item) ? String(item) : 'null');
        return;
      case 'bigint':
        emit(item.toString());
        return;
      case 'boolean':
        emit(item ? 'true' : 'false');
        return;
      case 'object': {
        if (depth >= PREVIEW_MAX_DEPTH) {
          emit('"…"');
          return;
        }
        if (Array.isArray(item)) {
          emit('[');
          for (let index = 0; index < item.length && !truncated; index++) {
            if (index > 0) emit(',');
            write(item[index], depth + 1);
          }
          emit(']');
          return;
        }
        emit('{');
        const object = item as Record<string, unknown>;
        const keys = Object.keys(object);
        for (let index = 0; index < keys.length && !truncated; index++) {
          if (index > 0) emit(',');
          emit(JSON.stringify(keys[index]) + ':');
          write(object[keys[index]], depth + 1);
        }
        emit('}');
        return;
      }
      default:
        emit('null');
    }
  };
  write(value, 0);
  return { text: parts.join(''), truncated };
}

/** A short, single-line preview used in tooltips, search results and collapsed nodes. */
export function previewValue(value: unknown, max = 120): string {
  if (value === null) return 'null';
  if (isRawNumber(value)) {
    const raw = value.raw;
    return raw.length > max ? raw.slice(0, max) + '…' : raw;
  }
  if (typeof value !== 'object') {
    const text = String(value).replace(/\s+/g, ' ');
    return text.length > max ? text.slice(0, max) + '…' : text;
  }
  // Only serialize one character more than needed to know whether to truncate.
  const text = serializeJsonLike(value, max + 1).text.replace(/\s+/g, ' ');
  return text.length > max ? text.slice(0, max) + '…' : text;
}

/** JSON text for a value that may contain bigints or RawNumbers (used by cells, previews, diffs). */
export function safeStringify(value: unknown): string {
  try {
    return serializeJsonLike(value, Infinity).text || 'null';
  } catch {
    return Array.isArray(value) ? '[…]' : '{…}';
  }
}
