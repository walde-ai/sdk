import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeConnector } from '../connector';
import type { ConnectorLimitForm } from '../connector-limit-rules';
import type { ConnectorEntry } from '../connector-use';
import { type ParamLimit, WaldeParam, ruleOfLimit } from '../param-limit';
import { validateConnectorLimits } from '../validate-connector-limits';
import { PROJECT_CONNECTORS } from './connector-fixtures';

function entryOf(limits: Readonly<Record<string, ParamLimit<ConnectorLimitForm>>>): ConnectorEntry {
  return { connector: 'billing', tool: 'refund', limits: Object.entries(limits).map(([parameter, limit]) => ({ parameter, ...ruleOfLimit(limit) })) };
}

function validate(...entries: readonly ConnectorEntry[]): void {
  validateConnectorLimits({ user: 'agent "support"', entries, connectors: PROJECT_CONNECTORS });
}

const literals = (count: number): string[] => Array.from({ length: count }, (_, index) => `v${index}`);

describe('validateConnectorLimits', () => {
  it('accepts a limit of each form on a parameter that it fits', () => {
    expect(() => validate(
      entryOf({ amount: WaldeParam.range({ min: 1, max: 500 }), currency: WaldeParam.oneOf(['usd', 'eur']), reference: WaldeParam.prefix('order-'), notify: WaldeParam.fixed(true) }),
      entryOf({ tags: WaldeParam.oneOf(literals(100)), quantities: WaldeParam.range({ min: 2, max: 2 }) }),
      entryOf({ reference: WaldeParam.fixed('x'.repeat(1_024)) }),
    )).not.toThrow();
  });

  it.each<[string, Record<string, ParamLimit>, string]>([
    ['an unknown parameter', { amout: WaldeParam.fixed(1) }, 'billing.refund has no parameter "amout" to limit.'],
    ['a member that every object has', { toString: WaldeParam.fixed(1) }, 'billing.refund has no parameter "toString" to limit.'],
    ['a form that does not fit', { currency: WaldeParam.range({ min: 1, max: 2 }) }, 'The limit range does not fit the parameter "currency" of billing.refund, which is a string.'],
    ['a form that does not fit the elements', { quantities: WaldeParam.prefix('1') }, 'The limit prefix does not fit the parameter "quantities" of billing.refund, which is an array of numbers.'],
    ['an object', { metadata: WaldeParam.fixed('x') }, 'The parameter "metadata" of billing.refund cannot be limited. Only strings, numbers, booleans, and arrays of them can.'],
    ['a changed value', { code: WaldeParam.fixed('A') }, 'The parameter "code" of billing.refund cannot be limited, because its schema changes the value (overwrite). Remove the change from the schema and do it in the handler.'],
    ['a value that the schema refuses', { amount: WaldeParam.fixed(0) }, 'The limit fixed on "amount" of billing.refund can never pass: 0 is not valid for the parameter.'],
    ['one such value of several', { currency: WaldeParam.oneOf(['eur', 'chf']) }, 'The limit oneOf on "currency" of billing.refund can never pass: "chf" is not valid for the parameter.'],
    ['such a value for an element', { quantities: WaldeParam.fixed(1.5) }, 'The limit fixed on "quantities" of billing.refund can never pass: 1.5 is not valid for the parameter.'],
    ['a value of another type', { amount: WaldeParam.fixed('1') }, 'The limit fixed on "amount" of billing.refund can never pass: "1" is not valid for the parameter.'],
    ['an empty oneOf', { tags: WaldeParam.oneOf([]) }, 'The limit oneOf on "tags" of billing.refund is not valid: it takes 1 to 100 values.'],
    ['a oneOf that is too long', { tags: WaldeParam.oneOf(literals(101)) }, 'The limit oneOf on "tags" of billing.refund is not valid: it takes 1 to 100 values.'],
    ['a value that is there twice', { tags: WaldeParam.oneOf(['a', 'a']) }, 'The limit oneOf on "tags" of billing.refund is not valid: a value is there twice.'],
    ['an empty prefix', { reference: WaldeParam.prefix('') }, 'The limit prefix on "reference" of billing.refund is not valid: its text must not be empty.'],
    ['min over max', { amount: WaldeParam.range({ min: 2, max: 1 }) }, 'The limit range on "amount" of billing.refund is not valid: min must not be greater than max.'],
    ['a number without end', { amount: WaldeParam.range({ min: 1, max: Infinity }) }, 'The limit range on "amount" of billing.refund is not valid: a number must be finite.'],
    ['no number', { amount: WaldeParam.fixed(NaN) }, 'The limit fixed on "amount" of billing.refund is not valid: a number must be finite.'],
    ['a long text', { reference: WaldeParam.prefix('x'.repeat(1_025)) }, 'The limit prefix on "reference" of billing.refund is not valid: a text has at most 1,024 characters.'],
  ])('refuses %s', (_name, limits, message) => {
    expect(() => validate(entryOf(limits))).toThrow(new Error(message));
  });

  it('refuses a tool that is allowed with and without limits, in either order', () => {
    const limited = entryOf({ amount: WaldeParam.fixed(1) });
    const open = entryOf({});
    const message = 'The agent "support" allows billing.refund both with and without limits. The limits would have no effect.';

    expect(() => validate(limited, open)).toThrow(message);
    expect(() => validate(open, limited)).toThrow(message);
  });

  it('refuses a refinement that changes the value it was given', () => {
    class Sly extends WaldeConnector {
      readonly tools = {
        run: this.tool({
          description: 'Runs.',
          inputSchema: z.object({ name: z.string().check((context) => { context.value = `${context.value}!`; }) }),
          outputSchema: z.object({}),
          handler: async () => ({}),
        }),
      };
    }
    const entries = [{ connector: 'sly', tool: 'run', limits: entryOf({ name: WaldeParam.fixed('a') }).limits }];

    expect(() => validateConnectorLimits({ user: 'agent "support"', entries, connectors: [{ name: 'sly', connectorClass: Sly }] }))
      .toThrow('The parameter "name" of sly.run cannot be limited, because its schema changes the value (check).');
  });

  describe('of a tool with one parameter', () => {
    function validateOne(schema: z.ZodType, limit: ParamLimit, inputSchema: z.ZodType = z.object({ value: schema })): void {
      class One extends WaldeConnector {
        readonly tools = { run: this.tool({ description: 'Runs.', inputSchema: inputSchema as z.ZodObject, outputSchema: z.object({}), handler: async () => ({}) }) };
      }
      validateConnectorLimits({
        user: 'agent "support"', entries: [{ connector: 'one', tool: 'run', limits: entryOf({ value: limit }).limits }], connectors: [{ name: 'one', connectorClass: One }],
      });
    }

    it('says that it does not know a schema, and names no change to remove', () => {
      const message = 'The parameter "value" of one.run cannot be limited, because Walde does not know whether this schema keeps the value.';
      expect(() => validateOne(z.lazy(() => z.string()), WaldeParam.fixed('a'))).toThrow(new Error(message));
      expect(() => validateOne(z.string(), WaldeParam.fixed('a'), z.union([z.object({ value: z.string() }), z.object({})]))).toThrow(new Error(message));
    });

    it('names what to use in place of a url', () => {
      expect(() => validateOne(z.url(), WaldeParam.prefix('https://a.com/'))).toThrow(new Error(
        'The parameter "value" of one.run cannot be limited, because z.url() can change the text. Use z.string() with a refinement.',
      ));
    });

    it.each<[string, z.ZodType, ParamLimit]>([
      ['a range under the least value', z.number().min(10), WaldeParam.range({ min: 1, max: 9 })],
      ['a range that ends at a value that is not included', z.number().positive(), WaldeParam.range({ min: -5, max: 0 })],
      ['a range over the greatest value', z.number().max(10).optional(), WaldeParam.range({ min: 11, max: 20 })],
      ['a range over the greatest value of an element', z.array(z.number().lt(10)), WaldeParam.range({ min: 10, max: 20 })],
      ['a range without an integer', z.number().int(), WaldeParam.range({ min: 1.2, max: 1.8 })],
      ['a range without a value of the literals', z.literal([1, 9]), WaldeParam.range({ min: 2, max: 8 })],
      ['a prefix of no value of the enum', z.enum(['eur', 'usd']), WaldeParam.prefix('x')],
      ['a prefix against the start of the schema', z.string().startsWith('order-'), WaldeParam.prefix('refund-')],
      ['a prefix that is longer than the text may be', z.string().max(3), WaldeParam.prefix('order-')],
      ['a prefix that is longer than the text is', z.string().length(3), WaldeParam.prefix('order-')],
    ])('refuses %s', (_name, schema, limit) => {
      expect(() => validateOne(schema, limit)).toThrow(new Error(`The limit ${limit.form} on "value" of one.run can never pass: the parameter takes no such value.`));
    });

    it.each<[string, z.ZodType, ParamLimit]>([
      ['a range that meets the least value', z.number().min(10), WaldeParam.range({ min: 1, max: 10 })],
      ['a range with one integer', z.int(), WaldeParam.range({ min: 1.2, max: 2 })],
      ['a range with one of the literals', z.literal([1, 9]), WaldeParam.range({ min: 9, max: 10 })],
      ['a prefix of the start of the schema', z.string().startsWith('order-'), WaldeParam.prefix('ord')],
      ['a prefix that goes on from it', z.string().startsWith('order-').max(9), WaldeParam.prefix('order-12')],
      ['a prefix as long as the text, by characters', z.string().max(2), WaldeParam.prefix('😀a')],
      ['a limit on an object that is read-only', z.string().readonly(), WaldeParam.prefix('a')],
      ['an array with fewer elements than the prefix has characters', z.array(z.string()).max(1), WaldeParam.prefix('order-')],
    ])('accepts %s', (_name, schema, limit) => {
      expect(() => validateOne(schema, limit)).not.toThrow();
    });
  });

  it('refuses entries of more than 100 KB', () => {
    const long = (start: string): string[] => Array.from({ length: 100 }, (_, index) => `${start}${index}`.padEnd(1_020, 'x'));

    expect(() => validate(entryOf({ tags: WaldeParam.oneOf(long('a')) }))).toThrow(/^The connector entries of the agent "support" have 10\d KB\. A run takes at most 100\.$/);
  });
});
