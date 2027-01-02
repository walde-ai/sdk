import { describe, expect, it } from 'vitest';

import { WaldeStripe } from '../stripe';
import type { WaldeStripeEvent } from '../stripe-events';
import { STRIPE_EVENT_TYPES, type WaldeStripeEventType, stripeEventName } from '../walde-cloud-event';
import { EVENT_NAME_MAX_LENGTH, EVENT_NAME_PATTERN, WaldeEvent, isWaldeEventDefinition } from '../walde-event';

const EVENT: WaldeStripeEvent = {
  id: 'evt_1Q9xT2', type: 'checkout.session.completed', createdAt: '2026-12-23T09:14:02.000Z', mode: 'test', site: 's1a2b3',
  objectId: 'cs_test_a1B2', objectType: 'checkout.session', metadata: { walde_site: 's1a2b3' },
};

const issuesOf = (value: unknown): readonly string[] => {
  const result = WaldeStripe.event('invoice.paid').payload.safeParse(value);
  return result.success ? [] : result.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);
};

describe('the events of Stripe that a task subscribes to', () => {
  it('have a name that the bus can carry, for every type of the catalog', () => {
    for (const type of STRIPE_EVENT_TYPES) {
      const definition = WaldeStripe.event(type);
      expect(isWaldeEventDefinition(definition)).toBe(true);
      expect(definition.name).toBe(stripeEventName(type));
      expect(definition.name).toMatch(EVENT_NAME_PATTERN);
      expect(definition.name.length).toBeLessThanOrEqual(EVENT_NAME_MAX_LENGTH);
    }
    expect(new Set(STRIPE_EVENT_TYPES.map(stripeEventName)).size).toBe(STRIPE_EVENT_TYPES.length);
    expect(stripeEventName('customer.subscription.trial_will_end')).toBe('walde.stripe.customer.subscription.trial-will-end');
  });

  it('are those of the catalog, and a project defines none itself', () => {
    expect(() => WaldeStripe.event('payout.paid' as WaldeStripeEventType)).toThrow('A task cannot subscribe to Stripe\'s event "payout.paid". It can subscribe to: checkout.session.completed,');
    expect(() => WaldeEvent.define({ name: 'walde.stripe.payout.paid', payload: WaldeStripe.event('invoice.paid').payload })).toThrow('is reserved to the platform');
  });

  it('share one payload, so a task that hears several types has one schema', () => {
    for (const type of STRIPE_EVENT_TYPES) {
      expect(issuesOf({ ...EVENT, type })).toEqual([]);
    }
    expect(issuesOf({ ...EVENT, metadata: {}, addedLater: 1 })).toEqual([]);
  });

  it('are refused with the name of a member that is wrong, and without its value', () => {
    const issues = issuesOf({ ...EVENT, type: 'secret', mode: 'secret', objectId: 7, metadata: { order: ['secret'] } });
    expect(issues).toEqual([
      expect.stringMatching(/^type: Invalid input: expected one of checkout\.session\.completed, /), 'mode: Invalid input: expected one of test, live',
      'objectId: Invalid input: expected string', 'metadata.order: Invalid input: expected string',
    ]);
    expect(issues.join()).not.toContain('secret');
    expect(issuesOf({ ...EVENT, metadata: null })).toEqual(['metadata: Invalid input: expected object']);
  });
});
