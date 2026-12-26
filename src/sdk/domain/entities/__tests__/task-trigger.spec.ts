import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { SCHEDULE_BRAND, TRIGGER_BRAND, TRIGGER_PAYLOAD, WaldeTrigger } from '../task-trigger';
import { WaldeSchedule } from '../schedule';
import { WaldeEvent } from '../walde-event';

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

/**
 * The identified triggers and the phantom payload (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 1). The payload is a
 * member of the type alone: the factories write nothing under it, which is
 * what the push reads back. The schedule and event factories themselves
 * arrive with those triggers; their output's shape is pinned here through
 * the brands and symbols they will use.
 */
describe('WaldeTrigger: the phantom payload and the brands', () => {
  it('declares the phantom payload under a registered symbol, so two copies of the SDK agree on it', () => {
    expect(TRIGGER_PAYLOAD).toBe(Symbol.for('walde.task.trigger.payload'));
    expect(SCHEDULE_BRAND).toBe(Symbol.for('walde.task.schedule'));
  });

  it('writes nothing under the phantom payload: the http-api trigger carries the brand and its kind alone', () => {
    const trigger = WaldeTrigger.httpApi() as unknown as Record<PropertyKey, unknown>;

    expect(Reflect.ownKeys(trigger).map(String).sort()).toEqual([String(TRIGGER_BRAND), 'kind']);
    expect(trigger.kind).toBe('http-api');
    expect(TRIGGER_PAYLOAD in trigger).toBe(false);
  });

  it('keeps the builder frozen with its four factories', () => {
    expect(Object.isFrozen(WaldeTrigger)).toBe(true);
    expect(Object.keys(WaldeTrigger)).toEqual(['httpApi', 'schedule', 'event', 'whatsapp', 'conversation']);
  });
});

/**
 * `WaldeTrigger.schedule(id, schedule)` (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 2): a frozen trigger
 * under its id, carrying the schedule value as it was built, branded with
 * the trigger brand and writing nothing under the phantom payload.
 */
describe('WaldeTrigger.schedule', () => {
  it('builds a frozen schedule trigger: the brand, the kind, the id and the schedule value as it was built', () => {
    const schedule = WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome');
    const trigger = WaldeTrigger.schedule('nightly', schedule);

    expect(trigger.kind).toBe('schedule');
    expect(trigger.id).toBe('nightly');
    expect(trigger.schedule).toBe(schedule);
    expect(Object.isFrozen(trigger)).toBe(true);
    expect((trigger as Record<PropertyKey, unknown>)[TRIGGER_BRAND]).toBe(true);
    expect(TRIGGER_PAYLOAD in trigger).toBe(false);
    expect(Reflect.ownKeys(trigger).map(String).sort()).toEqual([String(TRIGGER_BRAND), 'id', 'kind', 'schedule']);
  });

  it('keeps the static input of a schedule on the trigger, for the push to read', () => {
    const trigger = WaldeTrigger.schedule('poll', WaldeSchedule.every(15).minutes().withInput({ region: 'eu' }));

    expect(trigger.schedule.input).toEqual({ region: 'eu' });
    expect(trigger.schedule.describe()).toBe('every 15 minutes');
  });

  it('answers a new frozen trigger on every call', () => {
    const schedule = WaldeSchedule.every(15).minutes();

    expect(WaldeTrigger.schedule('poll', schedule)).not.toBe(WaldeTrigger.schedule('poll', schedule));
    expect(WaldeTrigger.schedule('poll', schedule)).toEqual(WaldeTrigger.schedule('poll', schedule));
  });
});

/**
 * `WaldeTrigger.event(id, definition)` (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 3): a frozen trigger
 * under its id, carrying the event definition as it was built, branded with
 * the trigger brand and writing nothing under the phantom payload.
 */
describe('WaldeTrigger.event', () => {
  const schema = { safeParse: (raw: unknown) => ({ success: true as const, data: raw as { leadId: string } }) };
  const definition = WaldeEvent.define({ name: 'lead.created', payload: schema });

  it('builds a frozen event trigger: the brand, the kind, the id and the definition as it was built', () => {
    const trigger = WaldeTrigger.event('on-lead', definition);

    expect(trigger.kind).toBe('event');
    expect(trigger.id).toBe('on-lead');
    expect(trigger.event).toBe(definition);
    expect(trigger.event.name).toBe('lead.created');
    expect(Object.isFrozen(trigger)).toBe(true);
    expect((trigger as Record<PropertyKey, unknown>)[TRIGGER_BRAND]).toBe(true);
    expect(TRIGGER_PAYLOAD in trigger).toBe(false);
    expect(Reflect.ownKeys(trigger).map(String).sort()).toEqual([String(TRIGGER_BRAND), 'event', 'id', 'kind']);
  });

  it('answers a new frozen trigger on every call', () => {
    expect(WaldeTrigger.event('on-lead', definition)).not.toBe(WaldeTrigger.event('on-lead', definition));
    expect(WaldeTrigger.event('on-lead', definition)).toEqual(WaldeTrigger.event('on-lead', definition));
  });
});

describe('WaldeTrigger.whatsapp', () => {
  it('builds a frozen trigger whose id is the command, and writes nothing under the phantom payload', () => {
    const trigger = WaldeTrigger.whatsapp('order');

    expect(trigger).toEqual({ [TRIGGER_BRAND]: true, kind: 'whatsapp', id: 'order' });
    expect(Object.isFrozen(trigger)).toBe(true);
    expect(TRIGGER_PAYLOAD in trigger).toBe(false);
  });
});

describe('WaldeTrigger.conversation', () => {
  it('builds a frozen trigger with its id and its options, and writes nothing under the phantom payload', () => {
    const options = { title: 'Pizza order', description: 'Orders pizzas.', input: z.object({}), timeZone: 'Europe/Rome', confirm: true };
    const trigger = WaldeTrigger.conversation('order-by-chat', options);

    expect(trigger).toEqual({ [TRIGGER_BRAND]: true, kind: 'conversation', id: 'order-by-chat', options });
    expect(Object.isFrozen(trigger)).toBe(true);
    expect(TRIGGER_PAYLOAD in trigger).toBe(false);
  });
});
