import { describe, expect, it } from 'vitest';

import type { ConnectorUse } from '../connector-use';
import { resolveRunConnectors } from '../resolve-run-connectors';
import { PROJECT_CONNECTORS, Stripe, WhatsApp, labelsOf } from './connector-fixtures';

function resolve(agent: readonly ConnectorUse[], step?: readonly ConnectorUse[]) {
  return resolveRunConnectors({
    agent: { name: 'support', connectors: agent },
    ...(step === undefined ? {} : { step: { name: 'refund', connectors: step } }),
    projectConnectors: PROJECT_CONNECTORS,
  });
}

function allowing(count: number): ConnectorUse {
  return Array.from({ length: count }).reduce<ConnectorUse>((use) => use.allow('listPrices'), Stripe.use());
}

describe('resolveRunConnectors', () => {
  it('names each connector after its file, the entries of the agent before those of the step', () => {
    expect(resolve([Stripe.use().allow('listPrices')], [Stripe.use().allow('refundPayment'), WhatsApp.use().allow('send')])).toEqual([
      { connector: 'stripe', tool: 'listPrices', limits: [] },
      { connector: 'stripe', tool: 'refundPayment', limits: [] },
      { connector: 'whats-app', tool: 'send', limits: [] },
    ]);
  });

  it('answers nothing for a run without connectors', () => {
    expect(resolve([])).toEqual([]);
    expect(resolve([], [])).toEqual([]);
  });

  it('keeps several entries for one tool apart, in one use or in two', () => {
    expect(labelsOf(resolve([Stripe.use().allow('listPrices').allow('listPrices'), Stripe.use().allow('listPrices')]))).toEqual(['stripe.listPrices', 'stripe.listPrices', 'stripe.listPrices']);
  });

  it('refuses a use that allows nothing, of the agent and of the step', () => {
    expect(() => resolve([Stripe.use()])).toThrow('The agent "support" uses the connector "stripe" and allows none of its tools. Add .allow(\'<tool>\').');
    expect(() => resolve([], [Stripe.use()])).toThrow('The step "refund" uses the connector "stripe" and allows none of its tools. Add .allow(\'<tool>\').');
  });

  it('refuses a tool that the agent and its step both allow', () => {
    expect(() => resolve([Stripe.use().allow('listPrices').allow('refundPayment')], [Stripe.use().allow('refundPayment')]))
      .toThrow('The tool stripe.refundPayment is allowed by the agent "support" and by the step "refund", which runs it. Keep one of the two.');
  });

  it('refuses options of a connector of the project', () => {
    expect(() => resolve([WhatsApp.use({ warmFor: 60 }).allow('send')])).toThrow('The connector "whats-app" takes no options in use(). Read a setting from its environment.');
  });

  it('refuses a class that no file of connectors/ exports, also one with the name of a class that is', () => {
    class Other extends WhatsApp {}
    Object.defineProperty(Other, 'name', { value: 'Stripe' });

    expect(() => resolve([Other.use().allow('send')])).toThrow('The agent "support" uses the class Stripe, which no file of connectors/ exports.');
    expect(() => resolve([], [Other.use().allow('send')])).toThrow('The step "refund" uses the class Stripe, which no file of connectors/ exports.');
  });

  it('refuses a tool the connector does not have, also the name of a member that every object has', () => {
    const use = Stripe.use() as unknown as ConnectorUse;

    expect(() => resolve([use.allow('refund')])).toThrow('The agent "support" allows "refund", which is not a tool of the connector "stripe".');
    expect(() => resolve([], [use.allow('toString')])).toThrow('The step "refund" allows "toString", which is not a tool of the connector "stripe".');
  });

  it('refuses every use when the CLI names no connectors, and nothing else', () => {
    const withoutConnectors = (connectors: readonly ConnectorUse[]) => resolveRunConnectors({ agent: { name: 'support', connectors }, projectConnectors: undefined });

    expect(withoutConnectors([])).toEqual([]);
    expect(() => withoutConnectors([Stripe.use().allow('listPrices')])).toThrow('The agent "support" uses connectors, which this version of the Walde CLI does not know. Update the CLI.');
  });

  it('takes 100 entries for one run and refuses the next, those of the agent and of the step together', () => {
    expect(resolve([allowing(99)], [Stripe.use().allow('refundPayment')])).toHaveLength(100);
    expect(() => resolve([allowing(100)], [Stripe.use().allow('refundPayment')])).toThrow('The step "refund" has 101 connector entries, with those of its agent. A run takes at most 100.');
    expect(() => resolve([allowing(101)])).toThrow('The agent "support" has 101 connector entries. A run takes at most 100.');
  });
});
