import { describe, expect, it } from 'vitest';

import { TRIGGER_BRAND, WaldeTrigger } from '../task-trigger';

/**
 * A trigger is a frozen, branded descriptor: the push refuses a hand-written
 * `{ kind }` literal, so the brand is what tells a factory-made trigger from
 * one nothing checks.
 */
describe('WaldeTrigger.httpApi', () => {
  it('declares the http-api kind', () => {
    expect(WaldeTrigger.httpApi().kind).toBe('http-api');
  });

  it('is frozen, and carries the brand of a WaldeTrigger factory', () => {
    const trigger = WaldeTrigger.httpApi();

    expect(Object.isFrozen(trigger)).toBe(true);
    expect((trigger as Record<PropertyKey, unknown>)[TRIGGER_BRAND]).toBe(true);
  });

  it('brands under the registered symbol, so two copies of the SDK recognize each other\'s triggers', () => {
    expect(TRIGGER_BRAND).toBe(Symbol.for('walde.task.trigger'));
  });

  it('answers a new frozen descriptor on every call', () => {
    expect(WaldeTrigger.httpApi()).not.toBe(WaldeTrigger.httpApi());
    expect(WaldeTrigger.httpApi()).toEqual(WaldeTrigger.httpApi());
  });

  it('is frozen as a builder', () => {
    expect(Object.isFrozen(WaldeTrigger)).toBe(true);
  });
});
