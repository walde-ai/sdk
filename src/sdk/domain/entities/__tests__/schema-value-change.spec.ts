import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { findValueChange, readParameterSchemas } from '../schema-value-change';

const same = (value: unknown): unknown => value;

enum Priority { Low, High = 5 }

describe('findValueChange', () => {
  it.each([
    ['a string', z.string(), 'string', false],
    ['a string with checks', z.string().min(1).max(9).length(3).regex(/a/).startsWith('a').endsWith('c').includes('b').lowercase(), 'string', false],
    ['a refinement', z.string().refine(() => true).superRefine(() => undefined), 'string', false],
    ['an email', z.email(), 'string', false],
    ['a uuid of a string', z.string().uuid(), 'string', false],
    ['a date text', z.iso.datetime(), 'string', false],
    ['a format with a function', z.hex(), 'string', false],
    ['a number with checks', z.number().int().min(1).lt(5).multipleOf(2), 'number', false],
    ['an integer', z.int(), 'number', false],
    ['a boolean', z.boolean(), 'boolean', false],
    ['an enum', z.enum(['a', 'b']), 'string', false],
    ['an enum of numbers', z.enum({ one: 1, two: 2 }), 'number', false],
    ['a literal', z.literal([1, 2]), 'number', false],
    ['a description and a brand', z.string().describe('x').brand('Id'), 'string', false],
    ['an optional and nullable value', z.string().nullable().optional(), 'string', false],
    ['a read-only value with a default', z.number().readonly().default(1), 'number', false],
    ['a value with a prefault', z.number().prefault(1), 'number', false],
    ['an IBAN', z.iban(), 'string', false],
    ['the number of a credit card', z.creditCard(), 'string', false],
    ['a value that must be there', z.nonoptional(z.string().optional()), 'string', false],
    ['a parameter that `required` changed back', z.object({ id: z.number() }).partial().required().shape.id, 'number', false],
    ['a numeric enum of TypeScript, whose object also has the reverse keys', z.enum(Priority), 'number', false],
    ['a check that only describes', z.string().check(z.describe('x'), z.meta({ title: 'x' })), 'string', false],
    ['an array', z.array(z.string().min(1)).min(1).max(3), 'string', true],
    ['an optional array of nullable numbers', z.array(z.number().nullable()).optional(), 'number', true],
  ])('accepts %s', (_name, schema, type, isArray) => {
    expect(findValueChange(schema)).toMatchObject({ kind: 'unchanged', type, isArray });
  });

  it('answers the schema that a literal must pass: the whole parameter, or the element of an array', () => {
    const optional = z.string().optional();
    const element = z.number().min(1);

    expect(findValueChange(optional)).toMatchObject({ valueSchema: optional });
    expect(findValueChange(z.array(element).optional())).toMatchObject({ valueSchema: element });
  });

  it.each([
    ['overwrite', z.string().trim()],
    ['overwrite', z.string().toLowerCase()],
    ['overwrite', z.string().normalize()],
    ['overwrite', z.number().overwrite((value) => value + 1)],
    ['overwrite', z.array(z.string().trim())],
    ['overwrite', z.array(z.string()).overwrite((value) => value)],
    ['overwrite', z.string().toUpperCase().optional()],
    ['coerce', z.coerce.number()],
    ['coerce', z.coerce.string().optional()],
    ['coerce', z.coerce.boolean()],
    ['url', z.url({ normalize: true })],
    ['url', z.url()],
    ['url', z.string().url()],
    ['catch', z.string().catch('x')],
    ['transform', z.string().transform(same)],
    ['transform', z.preprocess(same, z.string())],
    ['pipe', z.string().pipe(z.string())],
    ['pipe', z.string().pipe(z.email())],
    ['pipe', z.stringbool()],
    ['transform', z.transform(same)],
  ])('names the change %s', (cause, schema) => {
    expect(findValueChange(schema)).toEqual({ kind: 'changed', cause });
  });

  it.each([
    ['an object', z.object({})],
    ['a union', z.union([z.string(), z.number()])],
    ['a literal of two types', z.literal(['a', 1])],
    ['null', z.null()],
    ['an array of arrays', z.array(z.array(z.string()))],
    ['a record', z.record(z.string(), z.string())],
    ['any value', z.any()],
  ])('takes no limit on %s', (_name, schema) => {
    expect(findValueChange(schema)).toEqual({ kind: 'unsupported' });
  });

  it.each([
    ['a lazy schema', z.lazy(() => z.string())],
    ['a check of a property', z.string().check(z.property('length', z.number()))],
    ['a template literal', z.templateLiteral(['order-', z.number()])],
    ['an array of such elements', z.array(z.lazy(() => z.string()))],
    ['a type', { _zod: { def: { type: 'later' } } }],
    ['a check', { _zod: { def: { type: 'string', checks: [{ _zod: { def: { check: 'later' } } }] } } }],
    ['a format', { _zod: { def: { type: 'string', check: 'string_format', format: 'later' } } }],
    ['checks that are no list', { _zod: { def: { type: 'string', checks: 'later' } } }],
    ['a check without a definition', { _zod: { def: { type: 'string', checks: [{}] } } }],
    ['no zod schema', { type: 'string' }],
    ['nothing', undefined],
  ])('says that it does not know %s', (_name, schema) => {
    expect(findValueChange(schema)).toEqual({ kind: 'unknown' });
  });
});

describe('readParameterSchemas', () => {
  it('reads the parameters of an object, also with a refinement', () => {
    const amount = z.number();

    expect(readParameterSchemas(z.strictObject({ amount }).refine(() => true))).toEqual({ kind: 'object', shape: { amount } });
    expect(readParameterSchemas(z.object({ amount }).readonly())).toEqual({ kind: 'object', shape: { amount } });
  });

  it.each([
    ['a union', z.union([z.object({}), z.object({})])],
    ['a lazy schema', z.lazy(() => z.object({}))],
    ['no zod schema', {}],
  ])('says that it does not know %s', (_name, schema) => {
    expect(readParameterSchemas(schema)).toEqual({ kind: 'unknown' });
  });

  it.each([
    ['pipe', z.object({}).transform(same)],
    ['pipe', z.preprocess(same, z.object({}))],
    ['overwrite', z.object({}).overwrite((value) => value)],
    ['catch', z.object({}).catch({})],
    ['overwrite', z.object({}).overwrite((value) => value).readonly()],
  ])('refuses a schema that is a %s', (cause, schema) => {
    expect(readParameterSchemas(schema)).toEqual({ kind: 'changed', cause });
  });
});
