import { describe, expect, it } from 'vitest';

import { WaldeParam, isParamLimit, ruleOfLimit } from '../param-limit';

describe('WaldeParam', () => {
  it.each([
    [WaldeParam.fixed('eur'), { form: 'fixed', operands: { value: { kind: 'literal', value: 'eur' } } }],
    [WaldeParam.oneOf([2, 1]), { form: 'oneOf', operands: { values: [{ kind: 'literal', value: 2 }, { kind: 'literal', value: 1 }] } }],
    [WaldeParam.prefix('acme/'), { form: 'prefix', operands: { value: { kind: 'literal', value: 'acme/' } } }],
    [WaldeParam.range({ min: 1, max: 5 }), { form: 'range', operands: { min: { kind: 'literal', value: 1 }, max: { kind: 'literal', value: 5 } } }],
  ])('makes a limit of a form with literals: %j', (limit, rule) => {
    expect(ruleOfLimit(limit)).toEqual(rule);
    expect(isParamLimit(limit)).toBe(true);
  });

  it.each([
    [WaldeParam.fixed(WaldeParam.bound('order')), { form: 'fixed', operands: { value: { kind: 'bound', name: 'order', allowAgentValue: false } } }],
    [WaldeParam.oneOf(WaldeParam.bound('orders')), { form: 'oneOf', operands: { list: { kind: 'bound', name: 'orders', allowAgentValue: false } } }],
    [WaldeParam.prefix(WaldeParam.bound('order', { allowAgentValue: true })), { form: 'prefix', operands: { value: { kind: 'bound', name: 'order', allowAgentValue: true } } }],
    [WaldeParam.range({ min: 1, max: WaldeParam.bound('total') }), { form: 'range', operands: { min: { kind: 'literal', value: 1 }, max: { kind: 'bound', name: 'total', allowAgentValue: false } } }],
  ])('keeps the name of a bound value in its position: %j', (limit, rule) => {
    expect(ruleOfLimit(limit)).toEqual(rule);
    expect(Object.values(limit.operands).every(Object.isFrozen)).toBe(true);
  });

  it('freezes a limit, and keeps no list of the caller', () => {
    const values = ['eur'];
    const limit = WaldeParam.oneOf(values);
    values.push('usd');

    expect(limit.operands.values).toHaveLength(1);
    expect([limit, limit.operands, limit.operands.values].every(Object.isFrozen)).toBe(true);
  });

  it.each([null, undefined, 'eur', {}, { form: 'fixed', operands: { value: { kind: 'literal', value: 1 } } }])('does not take %j for a limit', (value) => {
    expect(isParamLimit(value)).toBe(false);
  });
});
