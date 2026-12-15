import type { JsonValue } from './types';

export type FormatId = 'json' | 'json5' | 'yaml' | 'toml' | 'xml' | 'csv' | 'tsv' | 'query';

export interface FormatDef {
  id: FormatId;
  label: string;
  extensions: string[];
  note?: string;
  exportable: boolean;
  importable: boolean;
}

/**
 * Format metadata only – the actual parsers/serializers live in `convertImpl` and
 * are loaded on demand, keeping the initial bundle small.
 */
export const formats: FormatDef[] = [
  { id: 'json', label: 'JSON', extensions: ['json'], exportable: true, importable: true },
  { id: 'json5', label: 'JSON5', extensions: ['json5'], exportable: true, importable: true, note: 'Relaxed JSON with comments, unquoted keys and trailing commas.' },
  { id: 'yaml', label: 'YAML', extensions: ['yaml', 'yml'], exportable: true, importable: true },
  { id: 'toml', label: 'TOML', extensions: ['toml'], exportable: true, importable: true, note: 'TOML has no null value and requires a table at the root.' },
  { id: 'xml', label: 'XML', extensions: ['xml'], exportable: true, importable: true, note: 'Wrapped in a <root> element. Keys starting with @_ become attributes.' },
  { id: 'csv', label: 'CSV', extensions: ['csv'], exportable: true, importable: true, note: 'Arrays of objects become rows.' },
  { id: 'tsv', label: 'TSV', extensions: ['tsv'], exportable: true, importable: true },
  { id: 'query', label: 'Query string', extensions: ['txt'], exportable: true, importable: true, note: 'URL query string, e.g. ?a=1&b=2.' },
];

export function getFormat(id: string): FormatDef | undefined {
  return formats.find((format) => format.id === id);
}

/** Export the document to another format (loads the converter on demand). */
export async function exportTo(value: JsonValue, id: FormatId, indent = '  '): Promise<string> {
  const { exportTo: run } = await import('./convertImpl');
  return run(value, id, indent);
}

/** Import text in another format and return the parsed JSON value. */
export async function importFrom(text: string, id: FormatId): Promise<JsonValue> {
  const { importFrom: run } = await import('./convertImpl');
  return run(text, id);
}

/** Guess the format of a file from its extension, falling back to content heuristics. */
export function detectFormat(text: string, filename = ''): FormatId {
  const extension = filename.split('.').pop()?.toLowerCase() ?? '';
  const byExtension = formats.find((format) => format.extensions.includes(extension));
  if (byExtension) return byExtension.id;
  const trimmed = text.trim();
  if (!trimmed) return 'json';
  if (trimmed.startsWith('<')) return 'xml';
  if (/^[{\[]/.test(trimmed)) return 'json';
  if (!trimmed.includes('\n') && /^[?]?[\w.-]+=[^&\s]*([&][\w.-]+=[^&\s]*)*$/.test(trimmed)) return 'query';
  if (/^[\w.-]+\s*=\s*/m.test(trimmed) && !/^[\w-]+:/m.test(trimmed)) return 'toml';
  if (/^[ \t]*-\s/m.test(trimmed) || /^[\w-]+:(\s|$)/m.test(trimmed)) return 'yaml';
  return 'json';
}
