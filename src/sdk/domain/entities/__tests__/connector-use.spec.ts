import { describe, expect, it } from 'vitest';

import { WaldeParam } from '../param-limit';
import { Billing, Stripe, WhatsApp } from './connector-fixtures';

describe('ConnectorUse', () => {
  it('allows nothing until a tool is allowed', () => {
    const use = Stripe.use();

    expect(use.connectorClass).toBe(Stripe);
    expect(use.allowed).toEqual([]);
    expect(use.options).toBeUndefined();
  });

  it('keeps the tools in the order they were allowed, also when one is there twice', () => {
    const use = Stripe.use().allow('refundPayment').allow('listPrices').allow('refundPayment');

    expect(use.allowed).toEqual([{ tool: 'refundPayment', limits: [] }, { tool: 'listPrices', limits: [] }, { tool: 'refundPayment', limits: [] }]);
  });

  it('is never changed by allow, so a list can be shared as a constant', () => {
    const shared = Stripe.use().allow('listPrices');
    const wider = shared.allow('refundPayment');

    expect(shared.allowed).toHaveLength(1);
    expect(wider.allowed).toHaveLength(2);
    expect(Object.isFrozen(shared)).toBe(true);
    expect(Object.isFrozen(shared.allowed)).toBe(true);
    expect(Object.isFrozen(shared.allowed[0])).toBe(true);
  });

  it('keeps the options of a connector that defines its own use()', () => {
    const use = WhatsApp.use({ warmFor: 60 }).allow('send');

    expect(use.options).toEqual({ warmFor: 60 });
    expect(use.connectorClass).toBe(WhatsApp);
    expect(WhatsApp.use().allow('send').options).toBeUndefined();
  });

  it('holds the limits of a tool by parameter, frozen, and never those of an earlier entry', () => {
    const use = Billing.use()
      .allow('refund', { currency: WaldeParam.oneOf(['eur', 'usd']), amount: WaldeParam.range({ min: 1, max: 500 }) })
      .allow('refund');

    expect(use.allowed).toEqual([
      {
        tool: 'refund',
        limits: [
          { parameter: 'amount', form: 'range', operands: { min: { kind: 'literal', value: 1 }, max: { kind: 'literal', value: 500 } } },
          { parameter: 'currency', form: 'oneOf', operands: { values: [{ kind: 'literal', value: 'eur' }, { kind: 'literal', value: 'usd' }] } },
        ],
      },
      { tool: 'refund', limits: [] },
    ]);
    expect(Object.isFrozen(use.allowed[0].limits)).toBe(true);
  });

  it.each([
    ['undefined', [undefined]],
    ['null', [null]],
    ['a list', [[WaldeParam.fixed(1)]]],
    ['a third argument', [{ amount: WaldeParam.fixed(1) }, {}]],
  ])('refuses %s as limits, which would otherwise allow every call', (_name, given) => {
    expect(() => untyped(...given)).toThrow('allow(\'refund\', ...) of the connector class Billing takes one object of limits as its second argument');
  });

  it('refuses limits that name no parameter, or that WaldeParam did not make', () => {
    expect(() => untyped({})).toThrow('has limits that name no parameter. Leave them out to allow every call.');
    expect(() => untyped({ amount: { max: 10 } })).toThrow('has a limit on "amount" that is none of WaldeParam.');
    expect(() => untyped({ amount: undefined })).toThrow('has a limit on "amount" that is none of WaldeParam.');
  });
});

/** As JavaScript calls it. */
function untyped(...given: readonly unknown[]): unknown {
  return (Billing.use() as unknown as { allow(tool: string, ...given: readonly unknown[]): unknown }).allow('refund', ...given);
}
