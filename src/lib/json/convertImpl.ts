import type { JsonObject, JsonValue } from './types';
import { safeStringify } from './types';
import type { FormatId } from './convert';
import { stringifySync } from './format';
import { parseJson } from './parse';
import { isRawNumber, toNativeNumbers } from './rawNumber';

function isPlainRecord(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !isRawNumber(value);
}

/* -------------------------------- helpers -------------------------------- */

const CSV_SCAN_LIMIT = 50000;

/** RFC 4180 escaping for a single CSV cell. */
function csvCell(value: string, delimiter: string): string {
  if (value === '') return '';
  const needsQuotes =
    value.includes(delimiter) || value.includes('"') || value.includes('\n') || value.includes('\r') || /^\s|\s$/.test(value);
  if (!needsQuotes) return value;
  return `"${value.replace(/"/g, '""')}"`;
}

function cellOf(item: JsonValue): string {
  if (item === null) return '';
  if (typeof item === 'object' && !isRawNumber(item)) return safeStringify(item);
  return isRawNumber(item) ? item.raw : String(item);
}

/** Text of a primitive without relying on RawNumber's prototype (structured clones lose it). */
function primitiveText(item: unknown): string {
  if (item === null || item === undefined) return '';
  if (isRawNumber(item)) return item.raw;
  if (typeof item === 'object') return safeStringify(item);
  return String(item);
}

function toDelimited(value: JsonValue, delimiter: string): string {
  const rows: JsonValue[] = Array.isArray(value) ? value : [value];
  const columns: string[] = [];
  const seen = new Set<string>();
  let primitive = false;
  const scan = Math.min(rows.length, CSV_SCAN_LIMIT);
  for (let index = 0; index < scan; index++) {
    const row = rows[index];
    if (isPlainRecord(row)) {
      for (const key of Object.keys(row)) {
        if (!seen.has(key)) {
          seen.add(key);
          columns.push(key);
        }
      }
    } else primitive = true;
  }
  const lines: string[] = [];
  if (primitive || columns.length === 0) {
    lines.push(csvCell('value', delimiter));
    for (const row of rows) lines.push(csvCell(cellOf(row), delimiter));
    return lines.join('\n');
  }
  lines.push(columns.map((column) => csvCell(column, delimiter)).join(delimiter));
  for (const row of rows) {
    const object = isPlainRecord(row) ? row : {};
    lines.push(columns.map((column) => csvCell(column in object ? cellOf(object[column]) : '', delimiter)).join(delimiter));
  }
  return lines.join('\n');
}

/** A small, fast CSV parser (handles quotes, escaped quotes, CRLF and embedded newlines). */
function parseDelimited(text: string, delimiter: string): JsonValue {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let index = 0;
  const pushField = () => {
    row.push(field);
    field = '';
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };
  while (index < text.length) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        quoted = false;
        index++;
        continue;
      }
      field += char;
      index++;
      continue;
    }
    if (char === '"' && field === '') {
      quoted = true;
      index++;
      continue;
    }
    if (char === delimiter) {
      pushField();
      index++;
      continue;
    }
    if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++;
      pushRow();
      index++;
      continue;
    }
    field += char;
    index++;
  }
  if (field !== '' || row.length) pushRow();
  const cleaned = rows.filter((entry) => !(entry.length === 1 && entry[0].trim() === ''));
  if (cleaned.length === 0) return [];
  const header = cleaned[0];
  const looksTabular = header.length > 1 || cleaned.length > 2;
  if (!looksTabular) return cleaned.map((entry) => entry[0] ?? '') as JsonValue;
  const typed = (raw: string): JsonValue => {
    const trimmed = raw.trim();
    if (trimmed === '') return '';
    if (trimmed === 'null') return null;
    if (trimmed === 'true') return true;
    if (trimmed === 'false') return false;
    if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(trimmed) && trimmed.length < 16) {
      const number = Number(trimmed);
      if (Number.isFinite(number) && String(number) === trimmed.replace(/^\+/, '')) return number;
    }
    return raw;
  };
  const objects: JsonObject[] = [];
  for (let rowIndex = 1; rowIndex < cleaned.length; rowIndex++) {
    const entry = cleaned[rowIndex];
    const object: JsonObject = {};
    header.forEach((key, columnIndex) => {
      object[key.trim() || `column${columnIndex + 1}`] = typed(entry[columnIndex] ?? '');
    });
    objects.push(object);
  }
  return objects;
}

function parseQueryString(text: string): JsonValue {
  const params = new URLSearchParams(text.trim().replace(/^[?#]/, ''));
  const result: JsonObject = {};
  for (const [key, raw] of params) {
    const decoded: JsonValue = raw === '' ? '' : raw === 'true' ? true : raw === 'false' ? false : /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
    const existing = result[key];
    if (existing === undefined) result[key] = decoded;
    else if (Array.isArray(existing)) existing.push(decoded);
    else result[key] = [existing, decoded];
  }
  return result;
}

function stringifyQuery(value: JsonValue): string {
  const params = new URLSearchParams();
  const source = isPlainRecord(value) ? value : { value };
  for (const key of Object.keys(source)) {
    const item = source[key];
    if (Array.isArray(item)) for (const entry of item) params.append(key, primitiveText(entry));
    else params.append(key, primitiveText(item));
  }
  return params.toString();
}

/* ---------------------------- lazy dependencies --------------------------- */

function parsedPlain(text: string): JsonValue {
  const parsed = parseJson(text);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

const yaml = () => import('yaml');
const json5 = () => import('json5');
const toml = () => import('smol-toml');
const xml = () => import('fast-xml-parser');

/**
 * Convert parser output to a plain JSON value. YAML/TOML/XML parsers can return
 * Date objects, BigInts, Infinity or shared aliases; storing those in the tree
 * would silently corrupt them when serializing back to JSON.
 */
function toPlainJson(value: unknown): JsonValue {
  try {
    const text = JSON.stringify(value, (_key, item: unknown) => {
      if (typeof item === 'bigint') return item.toString();
      if (item instanceof Date) return item.toISOString();
      if (typeof item === 'number' && !Number.isFinite(item)) return null;
      if (item === undefined) return null;
      return item;
    });
    return (text === undefined ? null : JSON.parse(text)) as JsonValue;
  } catch {
    return value as JsonValue;
  }
}

/* ------------------------------- exporters ------------------------------- */

export async function exportTo(value: JsonValue, id: FormatId, indent = '  '): Promise<string> {
  switch (id) {
    case 'json':
      return stringifySync(value, { indent: indent === '\t' ? 'tab' : (indent.length as 0 | 2 | 4) });
    case 'csv':
      return toDelimited(value, ',');
    case 'tsv':
      return toDelimited(value, '\t');
    case 'query':
      return stringifyQuery(value);
    case 'yaml': {
      // Third-party formats only understand native numbers; raw decimals are approximated there.
      const YAML = await yaml();
      return YAML.stringify(toNativeNumbers(value), { lineWidth: 0, minContentWidth: 0 });
    }
    case 'json5': {
      const JSON5 = await json5();
      return JSON5.stringify(toNativeNumbers(value), null, indent === '\t' ? 1 : indent.length || 2);
    }
    case 'toml': {
      const TOML = await toml();
      return TOML.stringify(toNativeNumbers(value) as Parameters<typeof TOML.stringify>[0]);
    }
    case 'xml': {
      const { XMLBuilder } = await xml();
      // `ignoreAttributes: false` makes @_-prefixed keys real XML attributes
      // (the parser reads them back the same way).
      return new XMLBuilder({
        ignoreAttributes: false,
        attributeNamePrefix: '@_',
        format: indent !== '',
        indentBy: indent,
      }).build({ root: toNativeNumbers(value) }) as string;
    }
    default:
      throw new Error(`Cannot export to ${id}`);
  }
}

/* ------------------------------- importers ------------------------------- */

export async function importFrom(text: string, id: FormatId): Promise<JsonValue> {
  switch (id) {
    case 'json':
      return parsedPlain(text);
    case 'csv':
      return parseDelimited(text, ',');
    case 'tsv':
      return parseDelimited(text, '\t');
    case 'query':
      return parseQueryString(text);
    case 'yaml': {
      const YAML = await yaml();
      const value = YAML.parse(text, { strict: false });
      return toPlainJson(value ?? {});
    }
    case 'json5': {
      const JSON5 = await json5();
      return toPlainJson(JSON5.parse(text));
    }
    case 'toml': {
      const TOML = await toml();
      return toPlainJson(TOML.parse(text));
    }
    case 'xml': {
      const { XMLParser } = await xml();
      const parser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: '@_',
        parseTagValue: true,
        parseAttributeValue: true,
        trimValues: true,
        isArray: () => false,
      });
      const parsed = parser.parse(text) as JsonObject;
      const keys = Object.keys(parsed).filter((key) => key !== '?xml');
      return toPlainJson(keys.length === 1 ? (parsed[keys[0]] ?? {}) : parsed);
    }
    default:
      throw new Error(`Cannot import from ${id}`);
  }
}
