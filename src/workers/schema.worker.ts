import Ajv, { type ErrorObject } from 'ajv';
import Ajv2019 from 'ajv/dist/2019';
import Ajv2020 from 'ajv/dist/2020';
import type { SchemaIssue, SchemaValidation } from '../lib/json/schema-types';
import { detectSchemaDraft } from '../lib/json/schemaDraft';

export interface SchemaWorkerRequest {
  id: number;
  schema: unknown;
  value: unknown;
}

export type SchemaWorkerResponse = SchemaValidation & { id: number };

const options = { allErrors: true, strict: false, allowUnionTypes: true, allowMatchingProperties: true };

// Ajv instances are created lazily per requested draft (draft-07 by default).
let draft7: Ajv | null = null;
let draft2019: Ajv2019 | null = null;
let draft2020: Ajv2020 | null = null;

function compileSchema(schema: unknown): { (data: unknown): boolean; errors?: ErrorObject[] | null } {
  const draft = detectSchemaDraft(schema);
  const instance =
    draft === '2020-12'
      ? (draft2020 ??= new Ajv2020(options))
      : draft === '2019-09'
        ? (draft2019 ??= new Ajv2019(options))
        : (draft7 ??= new Ajv(options));
  return (instance as unknown as { compile: (schema: unknown) => { (data: unknown): boolean; errors?: ErrorObject[] | null } }).compile(
    schema,
  );
}

/** Ajv sees BigInt as an unknown type; validate its numeric value instead. */
function normalizeBigInts(value: unknown): unknown {
  if (typeof value === 'bigint') return Number(value);
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      if (typeof value[index] === 'bigint' || (value[index] && typeof value[index] === 'object')) value[index] = normalizeBigInts(value[index]) as never;
    }
    return value;
  }
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    for (const key of Object.keys(object)) {
      if (typeof object[key] === 'bigint' || (object[key] && typeof object[key] === 'object')) object[key] = normalizeBigInts(object[key]);
    }
    return value;
  }
  return value;
}

self.onmessage = (event: MessageEvent<SchemaWorkerRequest>) => {
  const { id, schema, value } = event.data;
  const reply = (response: SchemaWorkerResponse) => self.postMessage(response);
  try {
    // The worker owns its structured clone, so normalizing in place is safe.
    normalizeBigInts(value);
    const validate = compileSchema(schema);
    validate(value);
    const issues: SchemaIssue[] = (validate.errors ?? []).map((error) => ({
      path: error.instancePath || '/',
      message: error.message ?? 'Invalid value',
      keyword: error.keyword,
    }));
    reply({ id, ok: true, issues });
  } catch (error) {
    reply({ id, ok: false, message: error instanceof Error ? error.message : 'Invalid JSON Schema' });
  }
};
