/**
 * Numeric helpers shared by the tree, form and table editors.
 * Integers beyond Number.MAX_SAFE_INTEGER are preserved as BigInt; decimals
 * that cannot round-trip exactly are preserved as RawNumber.
 */
import { numericText, parseNumberToken, type NumericValue } from './json/rawNumber';

export function parseNumericText(raw: string): NumericValue | null {
  return parseNumberToken(raw);
}

export function numericToString(value: NumericValue): string {
  return numericText(value);
}

export function isBigInt(value: unknown): value is bigint {
  return typeof value === 'bigint';
}
