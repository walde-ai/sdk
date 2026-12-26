import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { exportJsonSchema } from '../../json-schema/export-json-schema';
import { type JsonSchemaPart, documentPart } from '../../json-schema/json-schema-part';
import type { WorkflowConditionCallback, WorkflowConditionNode } from '../workflow-condition';
import { type RecordedCondition, partAt, recordCondition, recordField } from '../workflow-state-recorder';

const StateSchema = z.object({
  message: z.string(),
  category: z.enum(['order', 'complaint', 'question']).optional(),
  count: z.number(),
  urgent: z.boolean().nullable(),
  items: z.array(z.string()).optional(),
  pair: z.tuple([z.string(), z.number()]),
  customer: z.object({ tier: z.enum(['gold', 'silver']), length: z.number(), isEmpty: z.boolean() }).optional(),
  code: z.union([z.string(), z.number()]),
  source: z.discriminatedUnion('kind', [z.object({ kind: z.literal('mail'), subject: z.string() }), z.object({ kind: z.literal('phone') })]),
  tags: z.record(z.string(), z.number()),
  payload: z.any(),
});

function stateOf(schema: z.ZodType): JsonSchemaPart {
  const result = exportJsonSchema(schema, 'output', 'strict');
  if (result.kind === 'failed') {
    throw new Error('The state has no export.');
  }
  return documentPart(result.schema);
}

const state = stateOf(StateSchema);

// The callbacks are untyped, as those of a project that leaves the annotation of `transitions` out.
function record(callback: WorkflowConditionCallback<unknown>): RecordedCondition {
  return recordCondition(state, callback);
}

function nodeOf(callback: WorkflowConditionCallback<unknown>): WorkflowConditionNode {
  const result = record(callback);
  if (result.kind === 'refused') {
    throw new Error(`The condition is refused: ${JSON.stringify(result.findings)}`);
  }
  return result.node;
}

const OPERATORS = [
  ['equals', 'eq'], ['notEquals', 'ne'], ['greaterThan', 'gt'],
  ['greaterThanOrEqual', 'gte'], ['lessThan', 'lt'], ['lessThanOrEqual', 'lte'],
] as const;

describe('recordCondition, the methods of a field', () => {
  it.each(OPERATORS)('records %s on a string, a number and a length', (method, operator) => {
    expect(nodeOf((s) => s.message[method]('m'))).toEqual({ kind: 'compare', path: ['message'], operator, value: 'm' });
    expect(nodeOf((s) => s.count[method](3))).toEqual({ kind: 'compare', path: ['count'], operator, value: 3 });
    expect(nodeOf((s) => s.message.length[method](3))).toEqual({ kind: 'length', path: ['message'], operator, value: 3 });
    expect(nodeOf((s) => s.items.length[method](3))).toEqual({ kind: 'length', path: ['items'], operator, value: 3 });
  });

  it('records equals and notEquals on a boolean', () => {
    expect(nodeOf((s) => s.urgent.equals(true))).toEqual({ kind: 'compare', path: ['urgent'], operator: 'eq', value: true });
    expect(nodeOf((s) => s.urgent.notEquals(false))).toEqual({ kind: 'compare', path: ['urgent'], operator: 'ne', value: false });
  });

  it.each(['message', 'category', 'count', 'urgent', 'items', 'pair', 'source', 'tags', 'payload', 'code'])('records isEmpty and isNotEmpty on %s', (field) => {
    expect(nodeOf((s) => s[field].isEmpty())).toEqual({ kind: 'empty', path: [field] });
    expect(nodeOf((s) => s[field].isNotEmpty())).toEqual({ kind: 'notEmpty', path: [field] });
  });

  it('reads the fields of an object, which win over the methods of the same name', () => {
    expect(nodeOf((s) => s.customer.tier.equals('gold'))).toEqual({ kind: 'compare', path: ['customer', 'tier'], operator: 'eq', value: 'gold' });
    expect(nodeOf((s) => s.customer.length.equals(2))).toEqual({ kind: 'compare', path: ['customer', 'length'], operator: 'eq', value: 2 });
    expect(nodeOf((s) => s.customer.isEmpty.equals(true))).toEqual({ kind: 'compare', path: ['customer', 'isEmpty'], operator: 'eq', value: true });
    expect(nodeOf((s) => s.customer.isNotEmpty())).toEqual({ kind: 'notEmpty', path: ['customer'] });
  });

  it('reads a field that one type of a union declares, any name of a record, and anything below an open field', () => {
    expect(nodeOf((s) => s.source.kind.equals('phone'))).toMatchObject({ path: ['source', 'kind'] });
    expect(nodeOf((s) => s.source.subject.isNotEmpty())).toMatchObject({ path: ['source', 'subject'] });
    expect(nodeOf((s) => s.tags.weight.greaterThan(1))).toMatchObject({ path: ['tags', 'weight'] });
    expect(nodeOf((s) => s.payload.deep.er.equals('x'))).toMatchObject({ path: ['payload', 'deep', 'er'] });
    expect(nodeOf((s) => s.payload.length.equals(0))).toMatchObject({ kind: 'length', path: ['payload'] });
  });

  it('accepts a value of any type of a union', () => {
    expect(nodeOf((s) => s.code.equals('x').or(s.code.greaterThan(3)))).toMatchObject({ kind: 'or' });
  });

  it('combines the conditions the callback combines', () => {
    expect(nodeOf((s) => s.category.equals('order').and(s.items.length.greaterThan(20)))).toEqual({
      kind: 'and',
      conditions: [
        { kind: 'compare', path: ['category'], operator: 'eq', value: 'order' },
        { kind: 'length', path: ['items'], operator: 'gt', value: 20 },
      ],
    });
  });

  it('follows a recursive state', () => {
    const node: z.ZodType = z.object({ name: z.string(), get next() { return node.optional(); } });
    const result = recordCondition(stateOf(node), (s) => s.next.next.next.name.equals('x'));

    expect(result).toMatchObject({ kind: 'recorded', node: { path: ['next', 'next', 'next', 'name'] } });
  });
});

describe('recordCondition, what it refuses', () => {
  it.each<[string, WorkflowConditionCallback<unknown>, string]>([
    ['a field', (s) => s.urgent, 'the field "urgent"'],
    ['a comparison of JavaScript', (s) => (s.count > 3) as never, 'boolean'],
    ['an equality of JavaScript', (s) => (s.message === 'x') as never, 'boolean'],
    ['nothing', () => undefined as never, 'undefined'],
    ['null', () => null as never, 'null'],
    ['a list', (s) => [s.count.equals(1)] as never, 'array'],
    ['a method', (s) => s.count.equals, 'function'],
    ['a promise', (async () => undefined) as never, 'object'],
  ])('refuses a callback that returns %s', (_label, callback, type) => {
    expect(record(callback)).toEqual({ kind: 'refused', findings: [{ kind: 'returned', type }] });
  });

  it.each<[string, WorkflowConditionCallback<unknown>]>([
    ['&&', (s) => s.message.equals('a') && s.count.equals(1)],
    ['|| as the first', (s) => s.message.equals('a') || s.count.equals(1)],
    ['|| after and', (s) => s.message.equals('a').and(s.urgent.equals(true)) || s.count.equals(1)],
    ['|| inside and', (s) => s.message.equals('a').and(s.urgent.equals(true) || s.count.equals(1))],
    ['|| before and', (s) => (s.message.equals('a') || s.urgent.equals(true)).and(s.count.equals(1))],
    ['a choice of JavaScript', (s) => (s.message.equals('a') ? s.urgent.equals(true) : s.count.equals(1))],
    ['a statement of its own', (s) => {
      s.message.equals('a');
      return s.count.equals(1);
    }],
  ])('refuses a comparison lost by %s', (_label, callback) => {
    expect(record(callback)).toEqual({ kind: 'refused', findings: [{ kind: 'dropped' }] });
  });

  it('accepts || and && between values that are no comparisons', () => {
    const limit = 0;
    const vip = true;
    expect(nodeOf((s) => s.count.greaterThan(limit || 20))).toMatchObject({ value: 20 });
    expect(nodeOf((s) => (vip ? s.count.greaterThan(1) : s.count.greaterThan(2)))).toMatchObject({ value: 1 });
  });

  it.each<[string, WorkflowConditionCallback<unknown>, readonly string[]]>([
    ['a field of the state', (s) => s.categry.equals('order'), ['categry']],
    ['a method on the state itself', (s) => s.isEmpty(), ['isEmpty']],
    ['a field of an object', (s) => s.customer.teir.equals('gold'), ['customer.teir']],
    ['a field below a string', (s) => s.message.text.equals('x'), ['message.text']],
    ['an item of a list', (s) => s.items[0].equals('x'), ['items.0']],
    ['the first undeclared name of a path, once', (s) => s.order.customer.name.length.equals(1), ['order']],
    ['every undeclared field', (s) => s.a.equals(1).and(s.b.isEmpty()), ['a', 'b']],
  ])('names %s that the state does not declare', (_label, callback, paths) => {
    expect(record(callback)).toEqual({ kind: 'refused', findings: paths.map((path) => ({ kind: 'field', path })) });
  });

  it.each<[string, WorkflowConditionCallback<unknown>, { method: string; path: string; type: string }]>([
    ['equals on a list', (s) => s.items.equals('x'), { method: 'equals', path: 'items', type: 'array' }],
    ['equals on an object', (s) => s.customer.equals('x'), { method: 'equals', path: 'customer', type: 'object' }],
    ['an order of booleans', (s) => s.urgent.greaterThan(false), { method: 'greaterThan', path: 'urgent', type: 'boolean' }],
    ['the length of a number', (s) => s.count.length.equals(1), { method: 'length', path: 'count', type: 'number' }],
    ['the length of a string or a number', (s) => s.code.length.equals(1), { method: 'length', path: 'code', type: 'string or number' }],
    ['an unknown method', (s) => s.category.startsWith('o'), { method: 'startsWith', path: 'category', type: 'string' }],
    ['an unknown method of a length', (s) => s.items.length.isEmpty(), { method: 'isEmpty', path: 'items.length', type: 'number' }],
  ])('names a method the field does not offer: %s', (_label, callback, finding) => {
    expect(record(callback)).toEqual({ kind: 'refused', findings: [{ kind: 'method', ...finding }] });
  });

  it.each<[string, WorkflowConditionCallback<unknown>, { path: string; value: string; type: string }]>([
    ['a value outside the enum', (s) => s.category.equals('ordr'), { path: 'category', value: '"ordr"', type: '"order", "complaint" or "question"' }],
    ['a value of another type', (s) => s.count.equals('3'), { path: 'count', value: '"3"', type: 'number' }],
    ['null', (s) => s.urgent.equals(null), { path: 'urgent', value: 'null', type: 'boolean or null' }],
    ['undefined', (s) => s.message.equals(undefined), { path: 'message', value: 'undefined', type: 'string' }],
    ['no number', (s) => s.count.lessThan(Number.NaN), { path: 'count', value: 'NaN', type: 'number' }],
    ['another field', (s) => s.message.equals(s.category), { path: 'message', value: 'the field "category"', type: 'string' }],
    ['a list', (s) => s.payload.equals(['a']), { path: 'payload', value: 'array', type: 'any type' }],
    ['an order with another type', (s) => s.message.lessThan(3), { path: 'message', value: '3', type: 'string' }],
    ['an order with a boolean', (s) => s.payload.lessThan(true), { path: 'payload', value: 'true', type: 'any type' }],
    ['a length with a string', (s) => s.items.length.equals('3'), { path: 'items.length', value: '"3"', type: 'number' }],
  ])('names a value the field cannot have: %s', (_label, callback, finding) => {
    expect(record(callback)).toEqual({ kind: 'refused', findings: [{ kind: 'value', ...finding }] });
  });

  it('accepts an order with a string that is none of the values of an enum', () => {
    expect(nodeOf((s) => s.category.lessThan('p'))).toMatchObject({ operator: 'lt', value: 'p' });
  });

  it('reports what it found although the callback throws later, and passes on an error of its own', () => {
    expect(record((s) => {
      s.categry.equals('order');
      throw new Error('late');
    })).toEqual({ kind: 'refused', findings: [{ kind: 'field', path: 'categry' }] });
    expect(() => record(() => {
      throw new Error('broken');
    })).toThrow('broken');
    expect(() => record((s) => s.count.equals(1).and(s.urgent)))
      .toThrow('.and(...) takes comparisons such as s.<field>.equals(...); it received the field "urgent"');
  });
});

describe('recordField', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Callback = (s: any) => unknown;

  it.each<[string, Callback, readonly string[]]>([
    ['a field', (s) => s.message, ['message']],
    ['an optional field', (s) => s.category, ['category']],
    ['a field below another', (s) => s.customer.tier, ['customer', 'tier']],
    ['a field below an optional one, read as TypeScript asks for it', (s) => s.customer?.tier, ['customer', 'tier']],
    ['a field with the name of a method', (s) => s.customer.length, ['customer', 'length']],
    ['a field of one object of a union', (s) => s.source.subject, ['source', 'subject']],
    ['a value of a record', (s) => s.tags.weight, ['tags', 'weight']],
  ])('answers the path and the type of %s', (_label, callback, path) => {
    expect(recordField(state, callback)).toMatchObject({ kind: 'field', path, part: { document: state.document } });
  });

  it.each<[string, Callback, readonly string[]]>([
    ['a name', (s) => s.subject, ['subject']],
    ['a name below a field', (s) => s.customer.name, ['customer', 'name']],
    ['whatever stands below such a name', (s) => s.subject.first.second, ['subject']],
  ])('answers the path of %s that the state does not declare', (_label, callback, path) => {
    expect(recordField(state, callback)).toEqual({ kind: 'undeclared', path });
  });

  it('finds the type of a field again by its path', () => {
    for (const callback of [(s) => s.message, (s) => s.customer.tier, (s) => s.source.subject, (s) => s.tags.weight, (s) => s.payload.any] as Callback[]) {
      const field = recordField(state, callback);
      expect(field.kind === 'field' && partAt(state, field.path)).toEqual(field.kind === 'field' && field.part);
    }
    expect(partAt(state, ['subject'])).toBeNull();
    expect(partAt(state, ['subject', 'first'])).toBeNull();
  });

  it.each<[string, Callback]>([
    ['the state itself', (s) => s],
    ['a length', (s) => s.message.length],
    ['a length, read as TypeScript asks for one of an optional field', (s) => s.message?.length],
    ['a comparison', (s) => s.message.equals('Hi')],
    ['a method that a field does not have', (s) => s.message.trim()],
    ['a text made from a field', (s) => `${s.message}!`],
    ['two fields as a list', (s) => [s.message, s.category]],
    ['a field that it uses in another way too', (s) => { s.message.toString(); return s.message; }],
    ['nothing', () => undefined],
    ['null', () => null],
  ])('finds no field for %s', (_label, callback) => {
    expect(recordField(state, callback)).toEqual({ kind: 'none' });
  });

  it.each<[string, Callback, readonly string[]]>([
    ['another field', (s) => s.category ?? s.message, ['category']],
    ['a text', (s) => s.message || 'Nothing', ['message']],
    ['null', (s) => s.customer.tier ?? null, ['customer', 'tier']],
  ])('tells the field that falls back to %s', (_label, callback, path) => {
    expect(recordField(state, callback)).toEqual({ kind: 'fallback', path });
  });

  it('throws the error of a callback on, unless it follows from a field that is not declared', () => {
    expect(() => recordField(state, () => { throw new Error('No field today'); })).toThrow('No field today');
    expect(recordField(state, (s: { subject: { at: (index: number) => number } }) => s.subject.at(0).toFixed())).toEqual({ kind: 'none' });
  });
});
