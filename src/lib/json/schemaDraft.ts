export type SchemaDraft = 'draft-07' | '2019-09' | '2020-12';

/** Pick the JSON Schema dialect from the schema's `$schema` URI (Ajv's draft-07 is the default). */
export function detectSchemaDraft(schema: unknown): SchemaDraft {
  const uri = schema && typeof schema === 'object' && !Array.isArray(schema) ? (schema as { $schema?: unknown }).$schema : undefined;
  if (typeof uri !== 'string') return 'draft-07';
  if (/2020-12/.test(uri)) return '2020-12';
  if (/2019-09/.test(uri)) return '2019-09';
  return 'draft-07';
}
