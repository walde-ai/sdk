import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { exportJsonSchema, type JsonSchemaDocument } from '../../json-schema/export-json-schema';
import { type JsonSchemaObjectShape, type JsonSchemaPart, documentPart, objectShapeOfDocument } from '../../json-schema/json-schema-part';
import { checkLoopList, type LoopInputs, resolveLoopInputs } from '../resolve-loop-inputs';

const LABEL = 'The workflow "HandleOrder"';

function documentOf(schema: z.ZodType): JsonSchemaDocument {
  const exported = exportJsonSchema(schema, 'output', 'lenient');
  if (exported.kind === 'failed') {
    throw new Error('The schema of this test has no export.');
  }
  return exported.schema;
}

const shapeOfSchema = (schema: z.ZodType): JsonSchemaObjectShape => objectShapeOfDocument(documentOf(schema))!;

/** The type at a path of a state, as the recorder of the callbacks finds it. */
function partAt(document: JsonSchemaDocument, path: readonly string[]): JsonSchemaPart {
  let schema: any = document;
  for (const name of path) {
    schema = (schema.anyOf?.find((branch: any) => branch.properties !== undefined) ?? schema).properties[name];
  }
  return { document, schema };
}

describe('checkLoopList', () => {
  const check = (state: z.ZodType, ...path: readonly string[]) => {
    const stateSchema = documentOf(state);
    return checkLoopList({ key: 'checkStock', stateSchema, list: { path, part: partAt(stateSchema, path) } });
  };

  it('answers the type of the items of a list, at the top or inside an object', () => {
    const items = z.array(z.string());
    expect(check(z.object({ items }), 'items')).toMatchObject({ ok: true, items: { schema: { type: 'string' } } });
    expect(check(z.object({ order: z.object({ items }) }), 'order', 'items')).toMatchObject({ ok: true, items: { schema: { type: 'string' } } });
  });

  it.each<[string, z.ZodType, string]>([
    ['a text', z.string(), 'string'],
    ['a list that can be null', z.array(z.string()).nullable(), 'array of string or null'],
    ['a tuple', z.tuple([z.string(), z.number()]), 'tuple of string, number'],
    ['a field of any type', z.unknown(), 'any type'],
    ['one of two lists', z.union([z.array(z.string()), z.array(z.number())]), 'array of string or array of number'],
  ])('refuses %s', (_, items, type) => {
    expect(check(z.object({ items }), 'items')).toEqual({ ok: false, problem: `The step "checkStock" loops over "items", which is ${type}; forEach needs a list.` });
  });

  it('leaves an optional list at the top to the check of the paths', () => {
    expect(check(z.object({ items: z.array(z.string()).optional() }), 'items')).toMatchObject({ ok: true });
    expect(check(z.object({ order: z.object({ items: z.array(z.string()) }).optional() }), 'order', 'items')).toMatchObject({ ok: true });
  });

  it.each<[string, z.ZodType, string]>([
    ['the list', z.object({ items: z.array(z.string()).optional() }), 'items'],
    ['an object that can be null', z.object({ items: z.array(z.string()) }).nullable(), 'order'],
  ])('refuses a path on which %s can be missing', (_, order, part) => {
    expect(check(z.object({ order }), 'order', 'items')).toEqual({
      ok: false, problem: `The step "checkStock" loops over "order.items", and "${part}" is optional there.`,
    });
  });

  it('refuses a path that only one of two objects has', () => {
    const order = z.union([z.object({ items: z.array(z.string()) }), z.object({ note: z.string() })]);
    expect(check(z.object({ order }), 'order', 'items')).toMatchObject({ ok: false, problem: expect.stringContaining('and "items" is optional there') });
  });
});

describe('resolveLoopInputs', () => {
  const STATE = z.object({ warehouse: z.string(), sku: z.number(), note: z.string().optional(), item: z.string() });
  const LINE = z.object({ sku: z.string(), quantity: z.number(), hint: z.string().optional() });

  const resolve = (item: z.ZodType, input: z.ZodType, isInputComplete = true): LoopInputs => resolveLoopInputs({
    key: 'checkStock', label: LABEL, path: ['order', 'items'], items: documentPart(documentOf(item)), state: shapeOfSchema(STATE), input: shapeOfSchema(input), isInputComplete,
  });

  it('takes a field from the item before the state, and leaves the others to the state', () => {
    const { reads, fromState, problems, warnings } = resolve(LINE, z.object({ sku: z.string(), hint: z.string().optional(), warehouse: z.string() }));
    expect({ problems, warnings }).toEqual({ problems: [], warnings: [] });
    expect(reads).toEqual([{ field: 'sku', required: true, source: 'item-field' }, { field: 'hint', required: false, source: 'item-field' }]);
    expect([...fromState.fields.keys()]).toEqual(['warehouse']);
    expect(fromState.required.has('warehouse')).toBe(true);
  });

  it('gives the whole item to the field `item`, before the field of the state with that name', () => {
    const { reads, fromState, problems } = resolve(z.string(), z.object({ item: z.string(), warehouse: z.string() }));
    expect(problems).toEqual([]);
    expect(reads).toEqual([{ field: 'item', required: true, source: 'item' }]);
    expect([...fromState.fields.keys()]).toEqual(['warehouse']);
  });

  it('takes a field `item` of the item before the whole item', () => {
    expect(resolve(z.object({ item: z.string() }), z.object({ item: z.string() })).reads).toEqual([{ field: 'item', required: true, source: 'item-field' }]);
  });

  it('knows no field of items of several types, only the whole item', () => {
    const items = z.union([z.object({ code: z.string() }), z.object({ code: z.string(), size: z.number() })]);
    const { reads, problems } = resolve(items, z.object({ code: z.string(), item: items }));
    expect(reads).toEqual([{ field: 'item', required: true, source: 'item' }]);
    expect(problems).toEqual(['The step "checkStock" reads "code", which neither the items of "order.items" nor the state declare.']);
  });

  it('follows a reference to the type of the items', () => {
    const document = { $defs: { line: { type: 'object', properties: { sku: { type: 'string' } }, required: ['sku'] } }, type: 'array' };
    const items = { document, schema: { $ref: '#/$defs/line' } };
    const input = shapeOfSchema(z.object({ sku: z.string() }));
    expect(resolveLoopInputs({ key: 'checkStock', label: LABEL, path: ['items'], items, state: shapeOfSchema(STATE), input, isInputComplete: true })).toMatchObject({
      problems: [], reads: [{ field: 'sku', source: 'item-field' }],
    });
  });

  it.each<[string, z.ZodType, z.ZodType, string]>([
    ['a field that neither has', LINE, z.object({ sku: z.string(), color: z.string() }),
      'The step "checkStock" reads "color", which neither the items of "order.items" nor the state declare.'],
    ['a field of the item with another type', LINE, z.object({ sku: z.string(), quantity: z.string() }),
      'The step "checkStock" reads "quantity" of each item as string; the items of "order.items" declare it as number.'],
    ['the whole item with another type', z.string(), z.object({ item: z.number() }),
      'The step "checkStock" reads each item of "order.items" as number; the list holds string.'],
    ['a field that is optional in the item', LINE, z.object({ hint: z.string() }),
      'The step "checkStock" needs "hint", which is optional in the items of "order.items".'],
  ])('refuses %s', (_, items, input, problem) => {
    expect(resolve(items, input).problems).toEqual([problem]);
  });

  it('leaves an optional field that neither has to the check of the state, which warns', () => {
    const { problems, fromState } = resolve(LINE, z.object({ sku: z.string(), color: z.string().optional() }));
    expect(problems).toEqual([]);
    expect([...fromState.fields.keys()]).toEqual(['color']);
  });

  it('warns of a loop that reads nothing of an item', () => {
    expect(resolve(LINE, z.object({ warehouse: z.string() })).warnings).toEqual([
      `${LABEL}: the step "checkStock" loops over "order.items" but reads nothing of an item. Name an input field "item" or after a field of the item.`,
    ]);
  });

  it('warns of a type that cannot be checked', () => {
    const warning = (field: string): string => `${LABEL}: the type of "${field}" read by the step "checkStock" could not be checked.`;
    expect(resolve(z.object({ sku: z.unknown() }), z.object({ sku: z.string() })).warnings).toEqual([warning('sku')]);
    expect(resolve(z.unknown(), z.object({ item: z.string() })).warnings).toEqual([warning('item')]);
    expect(resolve(LINE, z.object({ sku: z.unknown() }), false).warnings).toEqual([warning('sku')]);
  });
});
