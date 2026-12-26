import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { JsonSchemaDocument } from '../export-json-schema';
import { foldJoins } from '../fold-joins';

const text = { type: 'string' };
const closed = (properties: JsonSchemaDocument, more: JsonSchemaDocument = {}): JsonSchemaDocument =>
  ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false, ...more });
const inField = (field: JsonSchemaDocument): JsonSchemaDocument => closed({ field });
const foldedField = (field: JsonSchemaDocument): unknown => (foldJoins(inField(field)).properties as JsonSchemaDocument).field;

/** What the platform makes of a folded state is compared with Zod in `state-schema-parity.test.ts` of packages/workflows. */
describe('foldJoins', () => {
  it('leaves a document without a join as it is, to the order of its keywords', () => {
    const document = z.toJSONSchema(z.object({
      code: z.string().regex(/a/).regex(/b/), price: z.number().multipleOf(2).multipleOf(3),
      list: z.array(z.object({ kind: z.enum(['a', 'b']) })), either: z.union([z.string(), z.object({ a: z.string() })]).nullable(),
    }), { io: 'output' }) as JsonSchemaDocument;
    expect(JSON.stringify(foldJoins(document))).toBe(JSON.stringify(document));
  });

  it('writes two closed objects as one, as an older zod leaves them and a newer one with descriptions', () => {
    const one = closed({ a: text, b: text });
    expect(foldedField({ allOf: [closed({ a: text }), closed({ b: text })] })).toEqual(one);
    expect(foldedField({ allOf: [closed({ a: text }, { description: 'one side' }), closed({ b: text })], description: 'both' })).toEqual({ ...one, description: 'both' });
  });

  it('is closed only when every side is, and open when one side is', () => {
    const { additionalProperties: _, ...unsaid } = closed({ b: text });
    for (const side of [unsaid, { ...unsaid, additionalProperties: {} }]) {
      expect(foldedField({ allOf: [closed({ a: text }), side] })).toEqual({ type: 'object', properties: { a: text, b: text }, required: ['a', 'b'], additionalProperties: {} });
    }
  });

  it('opens the fields of an object that says nothing about further ones, which is how zod writes one joined with a loose one', () => {
    const folded = z.toJSONSchema(z.object({ first: z.object({ a: z.string() }), name: z.string().default('none') }).and(z.looseObject({ b: z.string() })), { io: 'output' }) as JsonSchemaDocument;
    expect(folded.additionalProperties).toBeUndefined();
    expect(foldJoins(folded)).toEqual({ ...folded, properties: { ...(folded.properties as object), first: { ...closed({ a: text }), additionalProperties: {} } } });
  });

  it('gives a name that both sides describe the join of both', () => {
    const join = { allOf: [closed({ x: closed({ a: text }), y: text }), closed({ x: closed({ b: text }), y: { ...text, pattern: 'y' } })] };
    expect(foldedField(join)).toEqual(closed({ x: closed({ a: text, b: text }), y: { allOf: [text, { ...text, pattern: 'y' }] } }));
  });

  it('joins the elements of lists and tuples, and keeps the narrower limits', () => {
    const [left, right] = [closed({ a: text }), closed({ b: text })];
    const list = { type: 'array', items: left, minItems: 1, maxItems: 9 };
    expect(foldedField({ allOf: [list, { type: 'array', items: right, minItems: 2 }] })).toEqual({ type: 'array', items: closed({ a: text, b: text }), minItems: 2, maxItems: 9 });
    expect(foldedField({ allOf: [list, { type: 'array', prefixItems: [right], items: false, maxItems: 1 }] }))
      .toEqual({ type: 'array', prefixItems: [closed({ a: text, b: text })], items: false, minItems: 1, maxItems: 1 });
  });

  it('gives a join with a reference a definition, so that a recursive one ends', () => {
    const node = { properties: { next: { allOf: [{ $ref: '#' }, closed({ b: text })] } } };
    const document = { type: 'object', ...node, additionalProperties: false, $defs: { join1: text } };
    const { $defs: definitions, ...root } = foldJoins(document);
    expect(root).toEqual({ type: 'object', properties: { next: { $ref: '#/$defs/join2' } }, additionalProperties: false });
    expect(definitions).toEqual({
      join1: text,
      join2: { type: 'object', properties: { next: { $ref: '#/$defs/join2' }, b: text }, required: ['b'], additionalProperties: false },
    });
  });

  it('keeps the definitions of a document in one place when a join refers to the document', () => {
    const document = { ...closed({ name: text }), properties: { name: text, next: { allOf: [{ $ref: '#' }, { $ref: '#' }] } }, $defs: { used: text } };
    const next = { $ref: '#/$defs/join1' };
    expect(foldJoins(document).$defs).toEqual({ used: text, join1: { ...closed({ name: text }), properties: { name: text, next } } });
  });

  it('ends at a join that leads to itself alone, and leaves a reference that leads nowhere', () => {
    expect(foldJoins({ ...inField({ $ref: '#/$defs/loop' }), $defs: { loop: { allOf: [{ $ref: '#/$defs/loop' }, text] } } }).$defs).toMatchObject({ join1: text });
    const lost = { allOf: [{ $ref: '#/$defs/lost' }, closed({ a: text })] };
    expect(foldJoins(inField(lost)).$defs).toEqual({ join1: { allOf: [{ $ref: '#/$defs/lost' }, { type: 'object', properties: { a: text }, required: ['a'] }] } });
  });

  it('keeps the default beside a join before one inside it', () => {
    const [left, right] = [closed({ a: text }, { default: { a: 'x' } }), closed({ b: text })];
    expect(foldedField({ allOf: [left, right] })).toMatchObject({ default: { a: 'x' } });
    expect(foldedField({ allOf: [left, right], default: { a: 'y', b: 'y' } })).toMatchObject({ default: { a: 'y', b: 'y' } });
  });

  it('gives a union every combination that is possible', () => {
    const nothing = { type: 'null' };
    const orNull = (field: string): JsonSchemaDocument => ({ anyOf: [closed({ [field]: text }), nothing] });
    expect(foldedField({ allOf: [closed({ a: text }), orNull('b')] })).toEqual(closed({ a: text, b: text }));
    expect(foldedField({ allOf: [orNull('a'), orNull('b')] })).toEqual({ anyOf: [closed({ a: text, b: text }), nothing] });
  });

  it('takes the keys of a record that are known for fields, and refuses no key that another side declares', () => {
    const record = (propertyNames: JsonSchemaDocument): JsonSchemaDocument => ({ type: 'object', propertyNames, additionalProperties: text });
    const joined = (keys: JsonSchemaDocument): unknown => foldedField({ allOf: [closed({ a: text }), record({ type: 'string', ...keys })] });
    const both = { type: 'object', properties: { a: text, b: text }, required: ['a'], additionalProperties: false };
    const opened = { type: 'object', properties: { a: text }, required: ['a'] };
    for (const keys of [{ enum: ['b'] }, { const: 'b' }, { anyOf: [{ const: 'b' }] }]) {
      expect(joined(keys)).toEqual(both);
    }
    expect(joined({})).toEqual({ ...opened, additionalProperties: text });
    expect(joined({ pattern: '^x-' })).toEqual({ allOf: [opened, { type: 'object', patternProperties: { '^x-': text } }] });
    expect(joined({ minLength: 2 })).toEqual({ ...opened, additionalProperties: {} });
  });

  it('leaves apart what it cannot fold, with sides that refuse no field of each other at any depth', () => {
    const byPattern = { type: 'object', patternProperties: { '^x-': text } };
    const node = closed({ list: { type: 'array', items: { $ref: '#/$defs/node' } } });
    const document = { ...inField({ allOf: [closed({ a: closed({ b: text }), node: { $ref: '#/$defs/node' } }), byPattern] }), $defs: { node } };
    const open = (properties: JsonSchemaDocument): JsonSchemaDocument => ({ type: 'object', properties, required: Object.keys(properties) });
    expect(foldJoins(document)).toEqual({
      ...inField({ allOf: [open({ a: open({ b: text }), node: { $ref: '#/$defs/join1' } }), byPattern] }),
      $defs: { node, join1: open({ list: { type: 'array', items: { $ref: '#/$defs/join1' } } }) },
    });
  });

  it('writes out the combinations of joined unions up to a limit for the whole document', () => {
    const either = (name: string, inner: JsonSchemaDocument): JsonSchemaDocument => ({ anyOf: [closed({ [`${name}1`]: inner }), closed({ [`${name}2`]: inner })] });
    const deep = (depth: number): JsonSchemaDocument => (depth === 0 ? text : { allOf: [either('l', deep(depth - 1)), either('r', deep(depth - 1))] });
    const document = inField(deep(4));
    expect(JSON.stringify(foldJoins(document)).length).toBeLessThan(3 * JSON.stringify(document).length);
    const { allOf } = foldedField({ allOf: Array.from({ length: 8 }, (_unused, index) => either(`side${index}`, text)) }) as { allOf: readonly { readonly anyOf: readonly JsonSchemaDocument[] }[] };
    expect(allOf).toHaveLength(8);
    expect(allOf.flatMap(({ anyOf }) => anyOf).every((branch) => branch.additionalProperties === undefined)).toBe(true);
  });

  it('takes no value for a schema: a default, a constant, and a field with the name of a keyword', () => {
    const value = { allOf: [closed({ a: text }), closed({ b: text })] };
    const document = closed({ allOf: { const: value }, items: { default: value, type: 'object' }, choice: { enum: [value] } });
    expect(foldJoins(document)).toEqual(document);
  });

  it('takes __proto__ as a name like any other', () => {
    const own = JSON.parse('{"__proto__":{"type":"string"}}') as JsonSchemaDocument;
    expect(JSON.stringify(foldedField({ allOf: [closed(own), closed({ b: text })] }))).toContain('"properties":{"__proto__":{"type":"string"},"b":{"type":"string"}}');
  });
});
