import { parseJson } from './parse';
import { stringifySync } from './format';
import type { Indent } from './format';

export interface TextTool {
  id: string;
  label: string;
  description: string;
  run: (text: string, indent: Indent) => string;
}

const encodeBase64 = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

const decodeBase64 = (text: string) => {
  const binary = atob(text.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
};

const mustParse = (text: string) => {
  const result = parseJson(text);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

/** Text-level utilities (escape, encode, stringify…) that work on the raw document. */
export const textTools: TextTool[] = [
  {
    id: 'escapeString',
    label: 'Escape as JSON string',
    description: 'Turn the text into a quoted, escaped JSON string literal.',
    run: (text) => JSON.stringify(text),
  },
  {
    id: 'unescapeString',
    label: 'Unescape JSON string',
    description: 'Parse a JSON string literal back into its raw content.',
    run: (text) => {
      const value = mustParse(text);
      if (typeof value !== 'string') throw new Error('The document is not a JSON string');
      return value;
    },
  },
  {
    id: 'base64Encode',
    label: 'Base64 encode',
    description: 'Encode the text as Base64 (UTF-8 safe).',
    run: (text) => encodeBase64(text),
  },
  {
    id: 'base64Decode',
    label: 'Base64 decode',
    description: 'Decode Base64 text (UTF-8 safe).',
    run: (text) => decodeBase64(text),
  },
  {
    id: 'urlEncode',
    label: 'URL encode',
    description: 'Percent-encode the text.',
    run: (text) => encodeURIComponent(text),
  },
  {
    id: 'urlDecode',
    label: 'URL decode',
    description: 'Decode percent-encoded text.',
    run: (text) => decodeURIComponent(text.replace(/\+/g, ' ')),
  },
  {
    id: 'stringify',
    label: 'Stringify (JSON → string)',
    description: 'Serialize the document and wrap it in quotes.',
    run: (text, indent) => JSON.stringify(stringifySync(mustParse(text), { indent })),
  },
  {
    id: 'parse',
    label: 'Parse string → JSON',
    description: 'If the document is a JSON string, parse its content as JSON.',
    run: (text, indent) => {
      const value = mustParse(text);
      if (typeof value !== 'string') throw new Error('The document is not a JSON string');
      return stringifySync(mustParse(value), { indent });
    },
  },
  {
    id: 'sortKeys',
    label: 'Sort object keys (A → Z)',
    description: 'Recursively sort the keys of every object.',
    run: (text, indent) => stringifySync(mustParse(text), { indent, sortKeys: 'asc' }),
  },
  {
    id: 'sortKeysDesc',
    label: 'Sort object keys (Z → A)',
    description: 'Recursively sort the keys of every object, descending.',
    run: (text, indent) => stringifySync(mustParse(text), { indent, sortKeys: 'desc' }),
  },
  {
    id: 'escapeUnicode',
    label: 'Escape Unicode',
    description: 'Convert non-ASCII characters to \\uXXXX escapes.',
    run: (text, indent) => stringifySync(mustParse(text), { indent, escapeUnicode: true }),
  },
  {
    id: 'unescapeUnicode',
    label: 'Unescape Unicode',
    description: 'Convert \\uXXXX escapes back to readable characters.',
    run: (text, indent) => stringifySync(mustParse(text), { indent }),
  },
];

export function runTextTool(id: string, text: string, indent: Indent): string {
  const tool = textTools.find((entry) => entry.id === id);
  if (!tool) throw new Error(`Unknown tool "${id}"`);
  const result = tool.run(text, indent);
  if (result === text) throw new Error('Nothing to change – the document is already in this form');
  return result;
}
