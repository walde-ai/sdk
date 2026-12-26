import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { ConnectorEntry } from '../connector-use';
import { type JsonSchemaDocument, exportJsonSchema } from '../json-schema/export-json-schema';
import { type ParamLimit, WaldeParam, ruleOfLimit } from '../param-limit';
import { validateBoundValues } from '../validate-bound-values';
import { validateConnectorLimits } from '../validate-connector-limits';
import { PROJECT_CONNECTORS } from './connector-fixtures';

type Limits = Readonly<Record<string, ParamLimit>>;

const { bound } = WaldeParam;

function entryOf(limits: Limits): ConnectorEntry {
  return { connector: 'billing', tool: 'refund', limits: Object.entries(limits).map(([parameter, limit]) => ({ parameter, ...ruleOfLimit(limit) })) };
}

function inputSideOf(schema: z.ZodType): JsonSchemaDocument {
  const answer = exportJsonSchema(schema, 'input', 'lenient');
  if (answer.kind !== 'exported') {
    throw new Error('The schema has no JSON Schema');
  }
  return answer.schema;
}

/** Checks the entries as a push does: the limits first, then their bound values. */
function validate(limits: readonly Limits[], inputSchema: z.ZodType | null): void {
  const entries = limits.map(entryOf);
  validateConnectorLimits({ user: 'agent "support"', entries, connectors: PROJECT_CONNECTORS });
  const step = inputSchema === null ? null : { name: 'refund', inputSchema, inputJsonSchema: inputSideOf(inputSchema) };
  validateBoundValues({ user: step === null ? 'agent "support"' : 'step "refund"', entries, connectors: PROJECT_CONNECTORS, step });
}

describe('validateBoundValues', () => {
  it('accepts a bound value in each position, from fields that keep their value', () => {
    expect(() => validate([
      { reference: WaldeParam.fixed(bound('order')), currency: WaldeParam.oneOf(bound('currencies')), amount: WaldeParam.range({ min: 1, max: bound('total') }), notify: WaldeParam.fixed(bound('notify')) },
      { reference: WaldeParam.prefix(bound('order')), amount: WaldeParam.range({ min: bound('total'), max: bound('total') }), quantities: WaldeParam.fixed(bound('total')) },
    ], z.object({ order: z.string().min(1), currencies: z.array(z.enum(['eur', 'usd'])), total: z.number().int(), notify: z.boolean(), other: z.unknown() }))).not.toThrow();
  });

  const reference = { reference: WaldeParam.fixed(bound('paymentId')) };
  const mustBeThere = 'The input field "paymentId" of the step "refund" must be required, without a default, and not null, because a limit of billing.refund takes its value.';

  it.each<[string, Limits, z.ZodRawShape, string]>([
    ['a field that is not there', reference, { payment: z.string() }, 'The step "refund" has no input field "paymentId", which the limit on "reference" of billing.refund needs.'],
    ['a member that every object has', { reference: WaldeParam.fixed(bound('constructor')) }, {}, 'The step "refund" has no input field "constructor", which the limit on "reference" of billing.refund needs.'],
    ['an optional field', reference, { paymentId: z.string().optional() }, mustBeThere],
    ['a field with a default', reference, { paymentId: z.string().default('pi_1') }, mustBeThere],
    ['a field that can be null', reference, { paymentId: z.string().nullable() }, mustBeThere],
    ['a changed value', reference, { paymentId: z.string().trim() }, 'The input field "paymentId" of the step "refund" cannot bound a limit of billing.refund, because its schema changes the value (overwrite).'],
    ['a transformed value', reference, { paymentId: z.string().transform((text) => text.length) }, 'The input field "paymentId" of the step "refund" cannot bound a limit of billing.refund, because its schema changes the value (transform).'],
    ['a changed element', { currency: WaldeParam.oneOf(bound('all')) }, { all: z.array(z.string().toLowerCase()) }, 'The input field "all" of the step "refund" cannot bound a limit of billing.refund, because its schema changes the value (overwrite).'],
    ['another type', { amount: WaldeParam.range({ min: 1, max: bound('total') }) }, { total: z.string() }, 'The input field "total" of the step "refund" is a string. The limit range on "amount" of billing.refund needs a number.'],
    ['one value for a list', { currency: WaldeParam.oneOf(bound('all')) }, { all: z.string() }, 'The input field "all" of the step "refund" is a string. The limit oneOf on "currency" of billing.refund needs a list of strings.'],
    ['a list for one value', reference, { paymentId: z.array(z.string()) }, 'The input field "paymentId" of the step "refund" is a list of strings. The limit fixed on "reference" of billing.refund needs a string.'],
    ['a union', reference, { paymentId: z.union([z.string(), z.number()]) }, 'The input field "paymentId" of the step "refund" is not a string, a number, a boolean, or a list of one of them. The limit fixed on "reference" of billing.refund needs a string.'],
    ['an element that can be null', { tags: WaldeParam.oneOf(bound('all')) }, { all: z.array(z.string().nullable()) }, 'The input field "all" of the step "refund" is not a string, a number, a boolean, or a list of one of them. The limit oneOf on "tags" of billing.refund needs a list of strings.'],
    ...([
      ['a number under the literal min', { min: 100, max: bound('total') }, z.number().max(50)],
      ['a listed number under the literal min', { min: 100, max: bound('total') }, z.literal([1, 50])],
      ['a number over the literal max', { min: bound('total'), max: 100 }, z.number().gt(100)],
    ] as const).map(([name, range, total]): [string, Limits, z.ZodRawShape, string] => (
      [name, { amount: WaldeParam.range(range) }, { total }, 'The input field "total" of the step "refund" has no value that the limit range on "amount" of billing.refund could take.']
    )),
    ...([['an empty literal', z.literal('')], ['a text of no characters', z.string().max(0)], ['a text of the length 0', z.string().length(0)]] as const).map(([name, paymentId]): [string, Limits, z.ZodRawShape, string] => (
      [`${name} as a prefix`, { reference: WaldeParam.prefix(bound('paymentId')) }, { paymentId }, 'The input field "paymentId" of the step "refund" has no value that the limit prefix on "reference" of billing.refund could take.']
    )),
    ['a list that is always empty', { currency: WaldeParam.oneOf(bound('all')) }, { all: z.array(z.string()).max(0) }, 'The input field "all" of the step "refund" has no value that the limit oneOf on "currency" of billing.refund could take.'],
  ])('refuses %s', (_name, limits, shape, message) => {
    expect(() => validate([limits], z.object(shape))).toThrow(new Error(message));
  });

  it('accepts a field that has one value for the limit, and a long list, whose values can repeat', () => {
    expect(() => validate([
      { reference: WaldeParam.prefix(bound('owner')), currency: WaldeParam.oneOf(bound('all')), amount: WaldeParam.range({ min: 100, max: bound('total') }) },
    ], z.object({ owner: z.literal(['', 'acme/']), all: z.array(z.string()).min(101), total: z.number().max(100) }))).not.toThrow();
  });

  it('refuses a name with two types in one run, of an agent and of a step', () => {
    const limits = [{ amount: WaldeParam.fixed(bound('total')) }, { reference: WaldeParam.fixed(bound('total')) }];
    expect(() => validate(limits, null)).toThrow(new Error('The bound value "total" is a number in one limit of the agent "support" and a string in another.'));
    expect(() => validate(limits, z.object({ total: z.number() }))).toThrow(new Error('The bound value "total" is a number in one limit of the step "refund" and a string in another.'));
    expect(() => validate([{ tags: WaldeParam.oneOf(bound('tag')), reference: WaldeParam.fixed(bound('tag')) }], null))
      .toThrow(new Error('The bound value "tag" is a list of strings in one limit of the agent "support" and a string in another.'));
  });

  it('compares an agent by itself with no input', () => {
    expect(() => validate([reference], null)).not.toThrow();
  });
});

describe('validateConnectorLimits with bound values', () => {
  it.each<[string, Limits, string]>([
    ['a path', { reference: WaldeParam.fixed(bound('payment.id')) }, '"payment.id" is not the name of an input field. A bound value takes a field at the top level.'],
    ['a name that starts with a digit', { reference: WaldeParam.prefix(bound('1st')) }, '"1st" is not the name of an input field. A bound value takes a field at the top level.'],
    ['a parameter that no form fits', { metadata: WaldeParam.fixed(bound('note')) }, 'The parameter "metadata" of billing.refund cannot be limited. Only strings, numbers, booleans, and arrays of them can.'],
    ['a form that does not fit', { currency: WaldeParam.range({ min: bound('low'), max: 2 }) }, 'The limit range does not fit the parameter "currency" of billing.refund, which is a string.'],
    ['a literal beside it that is not valid', { amount: WaldeParam.range({ min: NaN, max: bound('total') }) }, 'The limit range on "amount" of billing.refund is not valid: a number must be finite.'],
    ['a literal beside it that leaves no value', { amount: WaldeParam.range({ min: bound('low'), max: 0 }) }, 'The limit range on "amount" of billing.refund can never pass: the parameter takes no such value.'],
  ])('refuses %s', (_name, limits, message) => {
    expect(() => validate([limits], null)).toThrow(new Error(message));
  });
});
