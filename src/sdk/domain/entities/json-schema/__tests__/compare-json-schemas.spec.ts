import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { type JsonSchemaCompatibility, compareJsonSchemas, compareJsonSchemasWithDefaults } from '../compare-json-schemas';
import { exportJsonSchema } from '../export-json-schema';
import { type JsonSchemaPart, documentPart } from '../json-schema-part';

/** The export of a real schema, on the side and in the mode the push uses for a source and for a target. */
function exported(schema: z.ZodType, side: 'input' | 'output'): JsonSchemaPart {
  const result = exportJsonSchema(schema, side, side === 'output' ? 'strict' : 'lenient');
  if (result.kind === 'failed') {
    throw new Error(`The schema has no export: ${JSON.stringify(result.failure)}`);
  }
  return documentPart(result.schema);
}

function compare(source: z.ZodType, target: z.ZodType): JsonSchemaCompatibility {
  return compareJsonSchemas(exported(source, 'output'), exported(target, 'input'));
}

type Case = readonly [label: string, source: z.ZodType, target: z.ZodType, expected: JsonSchemaCompatibility];

const order = z.object({ id: z.string(), total: z.number() });

const ROWS: Readonly<Record<string, readonly Case[]>> = {
  'an empty target': [
    ['anything', z.object({ a: z.array(z.string()) }), z.unknown(), 'compatible'],
    ['another empty schema', z.any(), z.any(), 'compatible'],
    ['a described empty schema', z.string(), z.any().describe('What the customer sent.'), 'compatible'],
  ],
  'a union': [
    ['one branch of it', z.string(), z.union([z.string(), z.number()]), 'compatible'],
    ['a union whose branches are all in it', z.union([z.string(), z.null()]), z.union([z.string(), z.number(), z.null()]), 'compatible'],
    ['a union with one branch more', z.union([z.string(), z.boolean()]), z.union([z.string(), z.number()]), 'incompatible'],
    ['a nullable field to one that is not', z.string().nullable(), z.string(), 'incompatible'],
    ['objects told apart by a field', z.discriminatedUnion('kind', [z.object({ kind: z.literal('a') }), z.object({ kind: z.literal('b') })]),
      z.union([z.object({ kind: z.literal('b') }), z.object({ kind: z.literal('a') })]), 'compatible'],
    ['values of several branches', z.enum(['a', 'b']), z.union([z.literal('a'), z.literal('b'), z.number()]), 'compatible'],
  ],
  'a const or an enum': [
    ['the same const', z.literal('order'), z.literal('order'), 'compatible'],
    ['fewer values', z.enum(['order']), z.enum(['order', 'complaint']), 'compatible'],
    ['one value more', z.enum(['order', 'question']), z.enum(['order', 'complaint']), 'incompatible'],
    ['a string', z.string(), z.enum(['order', 'complaint']), 'incompatible'],
    ['a value of another type', z.literal(1), z.literal('1'), 'incompatible'],
  ],
  'string, boolean and null': [
    ['the same type', z.string(), z.string(), 'compatible'],
    ['values of it', z.enum(['a', 'b']), z.string(), 'compatible'],
    ['another type', z.number(), z.string(), 'incompatible'],
    ['a boolean', z.boolean(), z.boolean(), 'compatible'],
    ['the value true', z.literal(true), z.boolean(), 'compatible'],
    ['a boolean to both of its values', z.boolean(), z.union([z.literal(true), z.literal(false)]), 'compatible'],
    ['a boolean to one of its values', z.boolean(), z.literal(true), 'incompatible'],
    ['null', z.null(), z.null(), 'compatible'],
    ['null to a string', z.null(), z.string(), 'incompatible'],
  ],
  'number and integer': [
    ['a number to an integer', z.number(), z.int(), 'compatible'],
    ['an integer to a number', z.int(), z.number(), 'compatible'],
    ['numeric values', z.literal([1, 2.5]), z.int(), 'compatible'],
    ['a string', z.string(), z.number(), 'incompatible'],
  ],
  'an array': [
    ['fitting items', z.array(z.enum(['a'])), z.array(z.string()), 'compatible'],
    ['a tuple whose items fit', z.tuple([z.string(), z.literal('x')]), z.array(z.string()), 'compatible'],
    ['a tuple with one item that does not', z.tuple([z.string(), z.number()]), z.array(z.string()), 'incompatible'],
    ['other items', z.array(z.number()), z.array(z.string()), 'incompatible'],
    ['a string', z.string(), z.array(z.string()), 'incompatible'],
    ['a string to a list of anything', z.string(), z.array(z.any()), 'incompatible'],
  ],
  'a tuple': [
    ['fitting items in the same positions', z.tuple([z.literal('a'), z.int()]), z.tuple([z.string(), z.number()]), 'compatible'],
    ['the items in other positions', z.tuple([z.number(), z.string()]), z.tuple([z.string(), z.number()]), 'incompatible'],
    ['one item less', z.tuple([z.string()]), z.tuple([z.string(), z.number()]), 'incompatible'],
    ['one item more', z.tuple([z.string(), z.number(), z.number()]), z.tuple([z.string(), z.number()]), 'incompatible'],
    ['more items of the rest', z.tuple([z.string(), z.number(), z.number()]), z.tuple([z.string()], z.number()), 'compatible'],
    ['a rest the target does not take', z.tuple([z.string()], z.number()), z.tuple([z.string()]), 'incompatible'],
    ['one item less than an optional one', z.tuple([z.string()]), z.tuple([z.string(), z.number().optional()]), 'compatible'],
    ['an item that may be missing', z.tuple([z.string(), z.number().optional()]), z.tuple([z.string(), z.number()]), 'incompatible'],
    ['an array', z.array(z.string()), z.tuple([z.string()]), 'incompatible'],
  ],
  'an object': [
    ['the same fields', order, order, 'compatible'],
    ['an extra field', order.extend({ note: z.string() }), order, 'compatible'],
    ['an extra field to a strict object', order.extend({ note: z.string() }), z.strictObject(order.shape), 'incompatible'],
    ['the same fields to a strict object', order, z.strictObject(order.shape), 'compatible'],
    ['a required field missing', z.object({ id: z.string() }), order, 'incompatible'],
    ['a required field that is optional', order.partial({ total: true }), order, 'incompatible'],
    ['a required field with a default', z.object({ id: z.string(), total: z.number().default(0) }), order, 'compatible'],
    ['an optional field missing', z.object({ id: z.string() }), order.partial({ total: true }), 'compatible'],
    ['an optional field of another type', z.object({ id: z.string(), total: z.string() }), order.partial({ total: true }), 'incompatible'],
    ['a nested field of another type', z.object({ order: order }), z.object({ order: z.object({ id: z.number() }) }), 'incompatible'],
    ['a list', z.array(z.string()), order, 'incompatible'],
    ['a record, which promises no field', z.record(z.string(), z.string()), z.object({ id: z.string() }), 'incompatible'],
    ['a record of every name', z.record(z.enum(['id', 'code']), z.string()), z.object({ id: z.string() }), 'compatible'],
    ['a record of other values to an optional field', z.record(z.string(), z.number()), z.object({ id: z.string().optional() }), 'incompatible'],
    ['an object open to other fields to a strict one', z.looseObject(order.shape), z.strictObject(order.shape), 'unknown'],
  ],
  'a record': [
    ['a record whose values fit', z.record(z.string(), z.literal(1)), z.record(z.string(), z.number()), 'compatible'],
    ['an object whose values fit', z.object({ a: z.number(), b: z.int().optional() }), z.record(z.string(), z.number()), 'compatible'],
    ['an object with one value that does not', order, z.record(z.string(), z.number()), 'incompatible'],
    ['a record of other values', z.record(z.string(), z.string()), z.record(z.string(), z.number()), 'incompatible'],
  ],
};

describe('compareJsonSchemas', () => {
  for (const [target, cases] of Object.entries(ROWS)) {
    it.each(cases)(`compares with ${target}: %s`, (_label, source, targetSchema, expected) => {
      expect(compare(source, targetSchema)).toBe(expected);
    });
  }

  it.each<[string, z.ZodType, z.ZodType]>([
    ['string', z.string().max(500), z.string().min(1).regex(/^a/)],
    ['format', z.string(), z.email()],
    ['number', z.number(), z.number().min(3).multipleOf(5)],
    ['list', z.array(z.string()), z.array(z.string()).nonempty().max(3)],
  ])('ignores the limits on a %s, which the step checks when it runs', (_label, source, target) => {
    expect(compare(source, target)).toBe('compatible');
  });

  it.each<[string, z.ZodType, z.ZodType]>([
    ['an empty source', z.unknown(), z.string()],
    ['an empty source inside an object', z.object({ a: z.any() }), z.object({ a: z.string() })],
    ['a source whose lists hold anything', z.array(z.any()), z.array(z.string())],
  ])('answers unknown for %s', (_label, source, target) => {
    expect(compare(source, target)).toBe('unknown');
  });

  it('prefers a difference to what it cannot tell, and a branch that fits to one it cannot tell', () => {
    expect(compare(z.object({ a: z.any(), b: z.string() }), z.object({ a: z.string(), b: z.number() }))).toBe('incompatible');
    const target = documentPart({ anyOf: [{ allOf: [{ type: 'string' }] }, { type: 'number' }] });
    expect(compareJsonSchemas(documentPart({ type: 'number' }), target)).toBe('compatible');
    expect(compareJsonSchemas(documentPart({ type: 'boolean' }), target)).toBe('unknown');
  });

  it('answers unknown for allOf on either side, unless the target takes anything', () => {
    const all = documentPart({ allOf: [{ type: 'string' }, { minLength: 1 }] });
    const text = documentPart({ type: 'string' });
    expect(compareJsonSchemas(all, text)).toBe('unknown');
    expect(compareJsonSchemas(text, all)).toBe('unknown');
    expect(compareJsonSchemas(all, documentPart({}))).toBe('compatible');
  });

  it('answers unknown for a reference that leads nowhere, or back to itself', () => {
    const text = documentPart({ type: 'string' });
    expect(compareJsonSchemas(documentPart({ $ref: '#/$defs/missing' }), text)).toBe('unknown');
    expect(compareJsonSchemas(documentPart({ $ref: 'https://example.com/schema.json' }), text)).toBe('unknown');
    expect(compareJsonSchemas(documentPart({ $ref: '#' }), text)).toBe('unknown');
  });

  it('resolves references inside their own document, and ends on recursive schemas', () => {
    const category = (name: z.ZodType): z.ZodType => {
      const node: z.ZodType = z.object({ name, get children() { return z.array(node); } });
      return node;
    };
    expect(compare(category(z.string()), category(z.string()))).toBe('compatible');
    expect(compare(z.object({ root: category(z.string()) }), z.object({ root: category(z.string()) }))).toBe('compatible');
    expect(compare(category(z.string()), category(z.number()))).toBe('incompatible');
  });

  it('ends on a union that contains itself', () => {
    const self: z.ZodType = z.union([z.string(), z.lazy(() => self)]);
    expect(compare(self, z.string())).toBe('compatible');
    expect(compare(z.literal('a'), self)).toBe('compatible');
    expect(compare(z.literal(1), self)).toBe('incompatible');
  });

  it('decodes the pointer of a reference', () => {
    const source = documentPart({ $ref: '#/$defs/a~1b%20c', $defs: { 'a/b c': { type: 'string' } } });
    expect(compareJsonSchemas(source, documentPart({ type: 'string' }))).toBe('compatible');
    expect(compareJsonSchemas(source, documentPart({ type: 'number' }))).toBe('incompatible');
    const percent = documentPart({ $ref: '#/$defs/100%', $defs: { '100%': { type: 'number' } } });
    expect(compareJsonSchemas(percent, documentPart({ type: 'number' }))).toBe('compatible');
  });
});

describe('compareJsonSchemasWithDefaults', () => {
  const tier = z.enum(['basic', 'gold']).default('basic');
  const customer = z.object({ name: z.string(), tier });
  const named = z.object({ name: z.string() });

  /** The target is what a value must be, on the side of a state: a default does not make a field optional there. */
  const withDefaults = (source: z.ZodType, target: z.ZodType): JsonSchemaCompatibility =>
    compareJsonSchemasWithDefaults(exported(source, 'output'), exported(target, 'output'));

  it.each<Case>([
    ['an object without the field that has a default', named, customer, 'compatible'],
    ['an object whose field is optional', named.extend({ tier: z.enum(['gold']).optional() }), customer, 'compatible'],
    ['the field with another type', named.extend({ tier: z.number() }), customer, 'incompatible'],
    ['an object without a field that has none', z.object({}), customer, 'incompatible'],
    ['a list of such objects', z.array(named), z.array(customer), 'compatible'],
    ['a pair of such objects', z.tuple([named, named]), z.tuple([customer, customer]), 'compatible'],
    ['such an object below another', z.object({ customer: named }), z.object({ customer }), 'compatible'],
    ['a type used twice, whose default is behind a reference', z.object({ a: named, b: named }), z.object({ a: customer, b: customer }), 'compatible'],
    ['an object for one that may be null', named, customer.nullable(), 'compatible'],
    ['an object or null for one that may be null', named.nullable(), customer.nullable(), 'compatible'],
    ['an object without a field that may be null and has a default', named, named.extend({ note: z.string().default('none').nullable() }), 'compatible'],
    ['an object for one of several', named, z.union([customer, z.string()]), 'incompatible'],
    ['an object for one of several or null', named, z.union([customer, z.string()]).nullable(), 'incompatible'],
    ['a record of such objects', z.record(z.string(), named), z.record(z.string(), customer), 'compatible'],
    ['a record of objects without a field that has none', z.record(z.string(), z.object({})), z.record(z.string(), customer), 'incompatible'],
    ['such an object under a name of its own, for a value of a record', z.object({ anna: named }), z.record(z.string(), customer), 'compatible'],
    ['a record of known names without one that has a default', z.object({ a: z.string() }), z.record(z.enum(['a', 'b']), z.string().default('none')), 'compatible'],
    ['a pair for a tuple whose third element has a default', z.tuple([named, named]), z.tuple([customer, customer, tier]), 'compatible'],
    ['a single for a tuple whose second element has none', z.tuple([named]), z.tuple([customer, customer, tier]), 'incompatible'],
  ])('compares %s', (_label, source, target, expected) => {
    expect(withDefaults(source, target)).toBe(expected);
  });

  it('is what tells the two comparisons apart', () => {
    expect(compareJsonSchemas(exported(named, 'output'), exported(customer, 'output'))).toBe('incompatible');
  });
});
