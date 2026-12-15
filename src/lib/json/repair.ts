import { parseJson } from './parse';

export interface RepairResult {
  ok: boolean;
  text: string;
  error?: string;
}

/**
 * Repair common JSON mistakes: trailing commas, comments, single quotes,
 * unquoted keys, new Date(), NaN/Infinity, Python literals, missing quotes…
 */
export async function repairJson(text: string): Promise<RepairResult> {
  const parsed = parseJson(text);
  if (parsed.ok) return { ok: true, text };
  try {
    const { jsonrepair } = await import('jsonrepair');
    return { ok: true, text: jsonrepair(text) };
  } catch (error) {
    return { ok: false, text, error: error instanceof Error ? error.message : 'Could not repair the document' };
  }
}
