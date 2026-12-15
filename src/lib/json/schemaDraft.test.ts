import { describe, expect, it } from 'vitest';
import { detectSchemaDraft } from './schemaDraft';
import { validateSchema } from './schemaClient';

describe('JSON Schema drafts', () => {
  it('detects the draft from $schema and defaults to draft-07', () => {
    expect(detectSchemaDraft({ $schema: 'https://json-schema.org/draft/2020-12/schema' })).toBe('2020-12');
    expect(detectSchemaDraft({ $schema: 'https://json-schema.org/draft/2019-09/schema' })).toBe('2019-09');
    expect(detectSchemaDraft({ $schema: 'http://json-schema.org/draft-07/schema#' })).toBe('draft-07');
    expect(detectSchemaDraft({ $schema: 'http://json-schema.org/draft-06/schema#' })).toBe('draft-07');
    expect(detectSchemaDraft({ type: 'object' })).toBe('draft-07');
    expect(detectSchemaDraft(null)).toBe('draft-07');
    expect(detectSchemaDraft('string')).toBe('draft-07');
  });

  it('validates with draft-07 keywords', async () => {
    const schema = { $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', required: ['id'], properties: { id: { type: 'integer' } } };
    const ok = await validateSchema(schema, { id: 1 });
    expect(ok).toEqual({ ok: true, issues: [] });
    const bad = await validateSchema(schema, { id: 'x' });
    expect(bad.ok).toBe(true);
    if (bad.ok) {
      expect(bad.issues).toHaveLength(1);
      expect(bad.issues[0]).toMatchObject({ path: '/id', keyword: 'type' });
    }
  });

  it('validates draft 2019-09 keywords (dependentRequired)', async () => {
    const schema = {
      $schema: 'https://json-schema.org/draft/2019-09/schema',
      type: 'object',
      properties: { credit_card: { type: 'number' }, billing_address: { type: 'string' } },
      dependentRequired: { credit_card: ['billing_address'] },
    };
    const missing = await validateSchema(schema, { credit_card: 1234 });
    expect(missing.ok).toBe(true);
    if (missing.ok) {
      expect(missing.issues.length).toBeGreaterThan(0);
      expect(missing.issues[0].keyword).toBe('dependentRequired');
    }
    expect(await validateSchema(schema, { credit_card: 1234, billing_address: 'Main St' })).toEqual({ ok: true, issues: [] });
  });

  it('validates draft 2020-12 keywords (prefixItems)', async () => {
    const schema = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'array',
      prefixItems: [{ type: 'integer' }, { type: 'string' }],
      items: false,
    };
    expect(await validateSchema(schema, [1, 'two'])).toEqual({ ok: true, issues: [] });
    const tooMany = await validateSchema(schema, [1, 'two', 'three']);
    expect(tooMany.ok).toBe(true);
    if (tooMany.ok) expect(tooMany.issues.some((issue) => issue.keyword === 'items')).toBe(true);
    const wrongFirst = await validateSchema(schema, ['one', 'two']);
    expect(wrongFirst.ok).toBe(true);
    if (wrongFirst.ok) expect(wrongFirst.issues.some((issue) => issue.keyword === 'type' && issue.path === '/0')).toBe(true);
  });

  it('reports invalid schemas as errors instead of throwing', async () => {
    const result = await validateSchema({ $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'nonsense' }, {});
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message.length).toBeGreaterThan(0);
  });
});
