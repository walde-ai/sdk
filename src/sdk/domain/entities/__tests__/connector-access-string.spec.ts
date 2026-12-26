import { describe, expect, it } from 'vitest';

import { accessSetHash, accessSetOf, connectorAccessString } from '../access-set';
import type { ConnectorLimit } from '../connector-limit-rules';
import type { BoundOperand, DeclaredLimit } from '../declared-limit-rules';

const LIST = { connector: 'stripe', tool: 'listPrices', limits: [] };
const REFUND = { connector: 'stripe', tool: 'refundPayment', limits: [] };

const AMOUNT = { parameter: 'amount', form: 'range', operands: { min: { kind: 'literal', value: 1 }, max: { kind: 'literal', value: 500 } } } as const;
const CURRENCY = { parameter: 'currency', form: 'oneOf', operands: { values: [{ kind: 'literal', value: 'EUR' }, { kind: 'literal', value: 'USD' }] } } as const;

type Entry = Parameters<typeof connectorAccessString>[0];

const limited = (...limits: readonly DeclaredLimit[]): Entry => ({ ...REFUND, limits });

function hashOf(...entries: readonly Entry[]): string {
  return accessSetHash(accessSetOf({ permissions: [], connectors: entries.map(connectorAccessString) }));
}

describe('connectorAccessString', () => {
  it('writes the members in one order without white space, whatever the order of the entry', () => {
    expect(connectorAccessString({ limits: [], tool: 'refundPayment', connector: 'stripe' })).toBe('{"connector":"stripe","tool":"refundPayment","limits":[]}');
  });

  it('changes the access set with each tool that is allowed or no longer allowed', () => {
    expect(new Set([hashOf(), hashOf(LIST), hashOf(REFUND), hashOf(LIST, REFUND)]).size).toBe(4);
  });

  it('gives equal sets for another order and for equal entries', () => {
    expect(hashOf(REFUND, LIST)).toBe(hashOf(LIST, REFUND));
    expect(hashOf(LIST, LIST)).toBe(hashOf(LIST));
  });

  it('is the text of a push without limits, byte for byte, and holds each limit by parameter', () => {
    expect(connectorAccessString(REFUND)).toBe('{"connector":"stripe","tool":"refundPayment","limits":[]}');
    expect(connectorAccessString(limited(AMOUNT, CURRENCY))).toBe('{"connector":"stripe","tool":"refundPayment","limits":['
      + '{"parameter":"amount","form":"range","operands":{"min":{"kind":"literal","value":1},"max":{"kind":"literal","value":500}}},'
      + '{"parameter":"currency","form":"oneOf","operands":{"values":[{"kind":"literal","value":"EUR"},{"kind":"literal","value":"USD"}]}}]}');
  });

  it('changes with a limit that is added, removed or changed, and with another order of the values', () => {
    const wider: ConnectorLimit = { ...AMOUNT, operands: { ...AMOUNT.operands, max: { kind: 'literal', value: 501 } } };
    const turned: ConnectorLimit = { ...CURRENCY, operands: { values: [...CURRENCY.operands.values].reverse() } };
    const hashes = [REFUND, limited(AMOUNT), limited(AMOUNT, CURRENCY), limited(wider, CURRENCY), limited(AMOUNT, turned)].map((entry) => hashOf(entry));

    expect(new Set(hashes).size).toBe(5);
  });

  it('does not change with the order in which two limits were written', () => {
    expect(connectorAccessString(limited(CURRENCY, AMOUNT))).toBe(connectorAccessString(limited(AMOUNT, CURRENCY)));
  });

  it('changes with the name of a bound value and with allowAgentValue, and writes its members in one order', () => {
    const upTo = (max: BoundOperand): DeclaredLimit => ({ parameter: 'amount', form: 'range', operands: { min: { kind: 'literal', value: 1 }, max } });
    const total = { allowAgentValue: false, name: 'total', kind: 'bound' } as const;
    expect(connectorAccessString(limited(upTo(total)))).toBe('{"connector":"stripe","tool":"refundPayment","limits":['
      + '{"parameter":"amount","form":"range","operands":{"min":{"kind":"literal","value":1},"max":{"kind":"bound","name":"total","allowAgentValue":false}}}]}');
    expect(connectorAccessString(limited({ parameter: 'currency', form: 'oneOf', operands: { list: total } }))).toContain('"operands":{"list":{"kind":"bound","name":"total","allowAgentValue":false}}');

    const hashes = [limited(AMOUNT), limited(upTo(total)), limited(upTo({ ...total, name: 'sum' })), limited(upTo({ ...total, allowAgentValue: true }))].map((entry) => hashOf(entry));
    expect(new Set(hashes).size).toBe(4);
  });
});
