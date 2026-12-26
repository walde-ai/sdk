import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { MAX_TOOL_JSON_SCHEMA_BYTES, exportJsonSchema, jsonSchemaBytes, patternWithLostFlags } from '../export-json-schema';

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

  it('leaves out a pattern with flags, which JSON Schema cannot hold, and keeps the others', () => {
    const schema = z.object({
      code: z.string().regex(/^ab$/i),
      plain: z.string().regex(/^x$/),
      both: z.string().regex(/a/i).regex(/b/),
      two: z.string().regex(/a/i).regex(/c/s).min(1),
      icon: z.emoji(),
      byKey: z.record(z.string().regex(/^k/i), z.number()),
      list: z.array(z.string().regex(/^i$/i).optional()),
    });
    for (const mode of ['strict', 'lenient'] as const) {
      expect(exportJsonSchema(schema, 'input', mode)).toMatchObject({
        kind: 'exported',
        warnings: [],
        schema: {
          properties: {
            code: { type: 'string' },
            plain: { type: 'string', pattern: '^x$' },
            both: { type: 'string', allOf: [{ pattern: 'b' }] },
            two: { type: 'string', minLength: 1 },
            icon: { type: 'string', format: 'emoji' },
            byKey: { type: 'object', additionalProperties: { type: 'number' } },
            list: { type: 'array', items: { type: 'string' } },
          },
        },
      });
      const text = JSON.stringify(exportJsonSchema(schema, 'input', mode));
      expect(text.match(/"pattern":"[^"]*"/g)).toEqual(['"pattern":"^x$"', '"pattern":"b"']);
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

describe('patternWithLostFlags', () => {
  it.each<[string, z.ZodType, string]>([
    ['the flag i', z.string().regex(/^[a-z]{3}$/i), '/^[a-z]{3}$/i'],
    ['the flag s, behind another check', z.string().min(1).regex(/^a.b$/s), '/^a.b$/s'],
    ['the flag m, beside the flag u', z.string().regex(/^a$/mu).optional(), '/^a$/mu'],
    ['the flag y, in a check of its own', z.string().check(z.regex(/a/y)), '/a/y'],
    ['the flag v', z.string().regex(new RegExp('^[a--b]$', 'v')), '/^[a--b]$/v'],
    ['the pattern of a mail address', z.email({ pattern: /^.+@example\.com$/i }), '/^.+@example\\.com$/i'],
    ['a format of the project', z.stringFormat('sku', /^sku-/i), '/^sku-/i'],
    ['the key of a record', z.record(z.string().regex(/^k/i), z.number()), '/^k/i'],
  ])('finds %s, wherever the schema has it', (_label, part, pattern) => {
    const schema = z.object({ name: z.string().regex(/^[a-z]$/), lines: z.array(z.object({ part })) });
    expect(patternWithLostFlags(schema, 'output')).toBe(pattern);
  });

  it('finds none when the flags change nothing, and none in what the library brings along', () => {
    const schema = z.object({
      ...{ plain: z.string().regex(/^[a-z]$/), letters: z.string().regex(/^\p{L}+$/u), all: z.string().regex(/a/dg) },
      ...{ mail: z.email(), id: z.uuid(), at: z.iso.datetime(), mood: z.emoji(), start: z.string().startsWith('A') },
      ...{ total: z.number().multipleOf(0.01), kind: z.enum(['a', 'b']), note: z.string().nullable() },
    });
    expect(patternWithLostFlags(schema, 'output')).toBeNull();
  });

  it('finds none in a value that has no export', () => {
    for (const candidate of [undefined, null, 'text', { safeParse: () => undefined }]) {
      expect(patternWithLostFlags(candidate, 'output')).toBeNull();
    }
  });
});
