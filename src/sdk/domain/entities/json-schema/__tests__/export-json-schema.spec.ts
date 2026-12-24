import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { MAX_TOOL_JSON_SCHEMA_BYTES, exportJsonSchema, jsonSchemaBytes } from '../export-json-schema';

describe('exportJsonSchema', () => {
  it('exports the input side without $schema, with the descriptions of the fields', () => {
    const schema = z.object({ orderId: z.string().describe('The order number.') });
    expect(exportJsonSchema(schema, 'input', 'strict')).toEqual({
      kind: 'exported',
      schema: {
        type: 'object',
        properties: { orderId: { type: 'string', description: 'The order number.' } },
        required: ['orderId'],
      },
      warnings: [],
    });
  });

  it('leaves a field with a default optional on the input side, and requires it on the output side', () => {
    const schema = z.object({ limit: z.number().default(10), name: z.string() });
    expect(exportJsonSchema(schema, 'input', 'strict')).toMatchObject({ schema: { required: ['name'] } });
    expect(exportJsonSchema(schema, 'output', 'strict')).toMatchObject({ schema: { required: ['limit', 'name'] } });
  });

  it('exports what a transform accepts on the input side, and fails on the output side', () => {
    const schema = z.object({ size: z.string().transform((text) => text.length) });
    expect(exportJsonSchema(schema, 'input', 'strict')).toMatchObject({
      kind: 'exported',
      schema: { properties: { size: { type: 'string' } } },
    });
    expect(exportJsonSchema(schema, 'output', 'strict')).toEqual({
      kind: 'failed',
      failure: { kind: 'unrepresentable', reason: 'Transforms cannot be represented in JSON Schema' },
    });
  });

  it('fails on a date in the mode strict, and gives it an empty schema with a warning in the mode lenient', () => {
    const schema = z.object({ at: z.date(), name: z.string() });
    for (const side of ['input', 'output'] as const) {
      expect(exportJsonSchema(schema, side, 'strict')).toEqual({
        kind: 'failed',
        failure: { kind: 'unrepresentable', reason: 'Date cannot be represented in JSON Schema' },
      });
      expect(exportJsonSchema(schema, side, 'lenient')).toMatchObject({
        kind: 'exported',
        schema: { type: 'object', properties: { at: {}, name: { type: 'string' } } },
        warnings: ['Date cannot be represented in JSON Schema'],
      });
    }
  });

  it('answers no warning for a complete schema in the mode lenient', () => {
    expect(exportJsonSchema(z.object({ a: z.string() }), 'output', 'lenient')).toMatchObject({ kind: 'exported', warnings: [] });
  });

  it('fails in both modes for a library without the interface, and for a value that is no schema', () => {
    const older = { safeParse: () => ({ success: true }), '~standard': { version: 1, vendor: 'zod' } };
    for (const mode of ['strict', 'lenient'] as const) {
      for (const candidate of [older, undefined, null, 'text']) {
        expect(exportJsonSchema(candidate, 'input', mode)).toEqual({ kind: 'failed', failure: { kind: 'no-export' } });
      }
    }
  });

  it('measures an exported schema in UTF-8 bytes, against the limit of a tool', () => {
    expect(MAX_TOOL_JSON_SCHEMA_BYTES).toBe(65_536);
    expect(jsonSchemaBytes({ description: 'è' })).toBe('{"description":""}'.length + 2);
    const large = exportJsonSchema(z.object({ a: z.string().describe('x'.repeat(70_000)) }), 'input', 'strict');
    expect(large.kind === 'exported' && jsonSchemaBytes(large.schema) > MAX_TOOL_JSON_SCHEMA_BYTES).toBe(true);
  });
});
