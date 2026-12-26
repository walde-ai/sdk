import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { exportJsonSchema, type JsonSchemaDocument } from '../../json-schema/export-json-schema';
import { objectShapeOfDocument } from '../../json-schema/json-schema-part';
import { checkCollectedElement, type CollectedElement } from '../check-collected-element';

const LABEL = 'The workflow "HandleOrder"';
const OUTPUT = z.object({ item: z.string(), available: z.boolean(), note: z.string().optional(), debug: z.string() });

function documentOf(schema: z.ZodType): JsonSchemaDocument {
  const exported = exportJsonSchema(schema, 'output', 'lenient');
  if (exported.kind === 'failed') {
    throw new Error('The schema of this test has no export.');
  }
  return exported.schema;
}

function check(list: z.ZodType, path: readonly string[] = ['unavailable'], output: z.ZodType = OUTPUT): CollectedElement {
  const document = documentOf(z.object({ list }));
  const part = { document, schema: (document.properties as Record<string, unknown>).list };
  return checkCollectedElement({ key: 'checkStock', label: LABEL, loopsOver: ['items'], target: { path, part }, output: objectShapeOfDocument(documentOf(output))! });
}

describe('checkCollectedElement', () => {
  const ELEMENT = z.object({ item: z.string(), available: z.boolean() });

  it.each<[string, z.ZodType]>([
    ['a list', z.array(ELEMENT)],
    ['a list with a default', z.array(ELEMENT).default([])],
    ['an optional list', z.array(ELEMENT).optional()],
    ['a list that can be null', z.array(ELEMENT).nullable()],
    ['a list whose items can be null', z.array(ELEMENT.nullable())],
  ])('takes from the output what the items of %s declare', (_, list) => {
    expect(check(list)).toEqual({ ok: true, field: 'unavailable', fields: ['item', 'available'], warnings: [] });
  });

  it('takes an optional field of the output that is optional in the items, and passes over one the output lacks', () => {
    const list = z.array(z.object({ item: z.string(), note: z.string().optional(), color: z.string().optional() }));
    expect(check(list)).toMatchObject({ ok: true, fields: ['item', 'note'] });
  });

  it('takes the whole output when nothing says what the items are, and warns', () => {
    expect(check(z.array(z.unknown()))).toEqual({
      ok: true, field: 'unavailable', fields: ['item', 'available', 'note', 'debug'],
      warnings: [`${LABEL}: the type of the results that the step "checkStock" collects into "unavailable" could not be checked.`],
    });
  });

  it('warns of a field whose type cannot be checked', () => {
    expect(check(z.array(z.object({ item: z.string() })), undefined, z.object({ item: z.unknown() }))).toMatchObject({
      ok: true, warnings: [`${LABEL}: the type of "item" that the step "checkStock" collects into "unavailable" could not be checked.`],
    });
  });

  it.each<[string, z.ZodType, readonly string[]]>([
    ['a field that is no list', z.string(), ['unavailable']],
    ['a list inside an object', z.array(ELEMENT), ['order', 'unavailable']],
    ['a tuple', z.tuple([ELEMENT]), ['unavailable']],
    ['a field of any type', z.unknown(), ['unavailable']],
  ])('refuses %s', (_, list, path) => {
    expect(check(list, path)).toEqual({
      ok: false, problem: `The step "checkStock" collects into "${path.join('.')}", which is not a list field at the top level of the state.`,
    });
  });

  it('refuses the list that the step loops over', () => {
    expect(check(z.array(ELEMENT), ['items'])).toEqual({ ok: false, problem: 'The step "checkStock" collects into "items", the list it loops over.' });
  });

  it.each<[string, z.ZodType, string]>([
    ['has a field of another type', z.object({ item: z.number() }), '"item" is string instead of number'],
    ['lacks a field they require', z.object({ item: z.string(), color: z.string() }), '"color" is missing or optional in the output'],
    ['has only as an option what they require', z.object({ note: z.string() }), '"note" is missing or optional in the output'],
    ['has two such faults', z.object({ item: z.number(), color: z.string() }), '"item" is string instead of number, "color" is missing or optional in the output'],
    ['is an object and they are not', z.string(), 'the items are string'],
    ['could be one of two objects', z.union([ELEMENT, z.object({ item: z.string() })]), 'the items are object { item: string, available: boolean } or object { item: string }'],
    ['has names and they are records', z.record(z.string(), z.string()), 'the items are record of string'],
  ])('refuses items when the output %s', (_, items, reason) => {
    expect(check(z.array(items))).toEqual({ ok: false, problem: `The step "checkStock" collects results into "unavailable", whose items do not accept them: ${reason}.` });
  });
});
