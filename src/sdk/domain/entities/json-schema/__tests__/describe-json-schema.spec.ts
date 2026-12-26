import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { describeJsonSchema, describeJsonSchemas } from '../describe-json-schema';
import { exportJsonSchema } from '../export-json-schema';
import { type JsonSchemaPart, documentPart } from '../json-schema-part';

function part(schema: z.ZodType): JsonSchemaPart {
  const result = exportJsonSchema(schema, 'output', 'lenient');
  if (result.kind === 'failed') {
    throw new Error('The schema has no export.');
  }
  return documentPart(result.schema);
}

function described(schema: z.ZodType): string {
  return describeJsonSchema(part(schema));
}

const recursiveUnion: z.ZodType = z.union([z.string(), z.array(z.string()), z.lazy(() => recursiveUnion)]);
const node: z.ZodType = z.object({ name: z.string(), get next() { return node.optional(); } });

describe('describeJsonSchema', () => {
  it.each<[string, z.ZodType]>([
    ['string', z.email()],
    ['number', z.int()],
    ['boolean', z.boolean()],
    ['null', z.null()],
    ['string or null', z.string().nullable()],
    ['"order", "complaint" or "question"', z.enum(['order', 'complaint', 'question'])],
    ['1', z.literal(1)],
    ['array of string', z.array(z.string())],
    ['array of (string or number)', z.array(z.union([z.string(), z.number()]))],
    ['array', z.array(z.any())],
    ['tuple of string, number', z.tuple([z.string(), z.number()])],
    ['object { id: string, tier?: "gold" }', z.object({ id: z.string(), tier: z.literal('gold').optional() })],
    ['object { customer: object, id: string }', z.object({ customer: z.object({ id: z.string() }), id: z.string() })],
    ['object {}', z.object({})],
    ['record of number', z.record(z.string(), z.number())],
    ['object { name: string, next?: object }', node],
    ['any type', z.any()],
    ['string or array of string', recursiveUnion],
  ])('describes %s', (expected, schema) => {
    expect(described(schema)).toBe(expected);
  });

  it('shortens a long list of values and of fields', () => {
    expect(described(z.enum(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']))).toBe('"a", "b", "c", "d", "e", "f", "g", "h" or 2 more');
    const wide = z.object(Object.fromEntries('abcdefghij'.split('').map((name) => [name, z.string()])));
    expect(described(wide)).toBe('object { a: string, b: string, c: string, d: string, e: string, f: string, g: string, h: string, and 2 more }');
  });

  it('names what it cannot read', () => {
    expect(describeJsonSchema(documentPart({ allOf: [{ type: 'string' }] }))).toBe('a combined type');
  });
});

describe('describeJsonSchemas', () => {
  const customer = (zip: z.ZodType): z.ZodType => z.object({ address: z.object({ lines: z.array(z.object({ zip })) }) });

  it('names two types as describeJsonSchema does when that tells them apart', () => {
    expect(describeJsonSchemas(part(z.string()), part(z.array(z.string())))).toEqual(['string', 'array of string']);
  });

  it('goes deeper into two types until their texts differ', () => {
    expect(describeJsonSchemas(part(customer(z.string())), part(customer(z.number())))).toEqual([
      'object { address: object { lines: array of object { zip: string } } }',
      'object { address: object { lines: array of object { zip: number } } }',
    ]);
  });

  it('ends on two recursive types with one text', () => {
    const [left, right] = describeJsonSchemas(part(node), part(node));
    expect(left).toBe(right);
  });
});
