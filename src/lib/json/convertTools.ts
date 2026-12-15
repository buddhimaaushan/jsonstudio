import { detectFormat } from './convert';
import { importFrom } from './convert';

const CONVERTIBLE = /\.(json5|ya?ml|xml|csv|tsv|toml)$/i;

/** Convert a non-JSON document into pretty JSON text. Returns null when not needed or not possible. */
export async function convertText(text: string, name: string, formatHint?: string): Promise<string | null> {
  const format = formatHint ?? (CONVERTIBLE.test(name) ? detectFormat(text, name) : 'json');
  if (format === 'json') return null;
  try {
    const value = await importFrom(text, format as Parameters<typeof importFrom>[1]);
    return JSON.stringify(value, null, 2);
  } catch {
    return null;
  }
}

/** `data.yaml` → `data.json`; unknown extensions are kept as they are. */
export function jsonName(name: string): string {
  return CONVERTIBLE.test(name) ? name.replace(CONVERTIBLE, '.json') : name;
}
