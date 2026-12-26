import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { type JsonSchemaDocument, exportJsonSchema } from '../export-json-schema';
import { documentPart, hasDefault, hasOpenPart, objectShapeOfDocument } from '../json-schema-part';

function exported(schema: z.ZodType): JsonSchemaDocument {
  const result = exportJsonSchema(schema, 'output', 'lenient');
  if (result.kind === 'failed') {
    throw new Error('The schema has no export.');
  }
  return result.schema;
}

const node: z.ZodType = z.object({ name: z.string(), get next() { return node.optional(); } });

describe('objectShapeOfDocument', () => {
  it.each<[string, z.ZodType, readonly string[]]>([
    ['an object', z.object({ a: z.string(), b: z.number().optional() }), ['a', 'b']],
    ['an object without fields', z.object({}), []],
    ['an object that accepts others', z.looseObject({ a: z.string() }), ['a']],
    ['two objects joined', z.intersection(z.object({ a: z.string() }), z.object({ b: z.string() })), ['a', 'b']],
    ['a recursive object', node, ['name', 'next']],
  ])('reads the fields of %s', (_label, schema, fields) => {
    expect([...(objectShapeOfDocument(exported(schema))?.fields.keys() ?? ['none'])]).toEqual(fields);
  });

  it.each<[string, z.ZodType]>([
    ['a record', z.record(z.string(), z.string())],
    ['a record of known names', z.record(z.enum(['a']), z.string())],
    ['a list', z.array(z.string())],
    ['an object or null', z.object({}).nullable()],
    ['anything', z.any()],
  ])('answers null for %s', (_label, schema) => {
    expect(objectShapeOfDocument(exported(schema))).toBeNull();
  });
});

describe('hasOpenPart', () => {
  it.each<[string, z.ZodType, boolean]>([
    ['a string', z.string(), false],
    ['an object of known types', z.object({ a: z.enum(['x']), b: z.tuple([z.string()]) }), false],
    ['a recursive object', node, false],
    ['a date', z.date(), true],
    ['a date in a list of objects', z.array(z.object({ at: z.date() })), true],
    ['a date in a tuple, or in what follows it', z.union([z.tuple([z.date()]), z.tuple([z.string()], z.date())]), true],
    ['a date in a record', z.record(z.string(), z.date()), true],
    ['a date or null', z.date().nullable(), true],
  ])('of %s is %s', (_label, schema, expected) => {
    expect(hasOpenPart(documentPart(exported(schema)))).toBe(expected);
  });
});

describe('hasDefault', () => {
  const $defs = { tier: { type: 'string', default: 'basic' }, name: { type: 'string' }, circle: { $ref: '#/$defs/circle' } };

  it.each([
    ['a default of its own', { type: 'string', default: '' }, true],
    ['the default null', { type: 'null', default: null }, true],
    ['the default of what it refers to', { $ref: '#/$defs/tier' }, true],
    ['a default beside a reference', { $ref: '#/$defs/name', default: 'Anna' }, true],
    ['the default of what may be null', { anyOf: [{ $ref: '#/$defs/tier' }, { type: 'null' }] }, true],
    ['the default of one branch of several', { anyOf: [{ $ref: '#/$defs/tier' }, { type: 'number' }] }, false],
    ['none', { $ref: '#/$defs/name' }, false],
    ['a reference to itself', { $ref: '#/$defs/circle' }, false],
    ['no schema', true, false],
  ])('sees %s', (_label, schema, expected) => {
    expect(hasDefault({ document: { $defs }, schema })).toBe(expected);
  });
});
