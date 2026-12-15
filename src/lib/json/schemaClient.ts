import type { SchemaIssue, SchemaValidation } from './schema-types';
import { toNativeNumbers } from './rawNumber';
import { detectSchemaDraft } from './schemaDraft';

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (value: SchemaValidation) => void; reject: (error: Error) => void }>();

function destroyWorker(reason: Error): void {
  for (const entry of pending.values()) entry.reject(reason);
  pending.clear();
  worker?.terminate();
  worker = null;
}

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('../../workers/schema.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<unknown>) => {
      const data = event.data as (SchemaValidation & { id: number }) | null;
      if (!data || typeof data !== 'object' || typeof data.id !== 'number') return;
      const { id, ...rest } = data;
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      entry.resolve(rest as SchemaValidation);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      destroyWorker(new Error(event.message || 'The schema worker could not start'));
    };
  }
  return worker;
}

function validateInWorker(schema: unknown, value: unknown): Promise<SchemaValidation> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    try {
      getWorker().postMessage({ id, schema, value });
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

/**
 * Validate a value against a JSON Schema. Runs in a Web Worker; if workers are
 * unavailable (CSP, unsupported browser) it transparently falls back to the
 * main thread so the feature always works.
 */
export async function validateSchema(schema: unknown, value: unknown): Promise<SchemaValidation> {
  // Ajv only understands native numbers; raw decimals are approximated for validation.
  const target = toNativeNumbers(value);
  try {
    return await validateInWorker(schema, target);
  } catch {
    return validateInMainThread(schema, target);
  }
}

interface MainThreadCompileOptions {
  allErrors: boolean;
  strict: boolean;
  allowUnionTypes: boolean;
  allowMatchingProperties: boolean;
}

interface MainThreadValidator {
  compile(schema: unknown): { (data: unknown): boolean; errors?: Array<{ instancePath?: string; message?: string; keyword?: string }> | null };
}

async function validateInMainThread(schema: unknown, value: unknown): Promise<SchemaValidation> {
  try {
    const options: MainThreadCompileOptions = { allErrors: true, strict: false, allowUnionTypes: true, allowMatchingProperties: true };
    const draft = detectSchemaDraft(schema);
    let ajv: MainThreadValidator;
    if (draft === '2020-12') {
      const { default: Ajv2020 } = await import('ajv/dist/2020');
      ajv = new Ajv2020(options) as unknown as MainThreadValidator;
    } else if (draft === '2019-09') {
      const { default: Ajv2019 } = await import('ajv/dist/2019');
      ajv = new Ajv2019(options) as unknown as MainThreadValidator;
    } else {
      const { default: Ajv } = await import('ajv');
      ajv = new Ajv(options) as unknown as MainThreadValidator;
    }
    // Clone so BigInt normalization never mutates the live document.
    const target = structuredClone(value);
    normalizeBigInts(target);
    const validate = ajv.compile(schema);
    validate(target);
    const issues: SchemaIssue[] = (validate.errors ?? []).map((error) => ({
      path: error.instancePath || '/',
      message: error.message ?? 'Invalid value',
      keyword: error.keyword ?? 'schema',
    }));
    return { ok: true, issues };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Invalid JSON Schema' };
  }
}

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
