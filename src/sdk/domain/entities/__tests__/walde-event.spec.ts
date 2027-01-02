import { STRIPE_EVENT_TYPES, stripeEventName } from '../walde-cloud-event';
import { describe, expect, it } from 'vitest';

import { WaldeValidationError } from '@/sdk/domain/errors';

import {
  EVENT_BRAND,
  EVENT_DATA_MAX_BYTES,
  EVENT_NAME_MAX_LENGTH,
  EVENT_NAME_PATTERN,
  PLATFORM_EVENT_NAMES,
  RESERVED_OP_PREFIXES,
  WaldeEvent,
  definePlatformEvent,
  isSubscribableEventName,
  isWaldeEventDefinition,
  isWaldeEventName,
  readEventPayload,
  reservedOpPrefixOf,
} from '../walde-event';
import type { WaldeEventDefinition } from '../walde-event';

/** An application event definition and the rules on its name (spec issues/2026-12-15-scheduled-event-triggers, part 1). */
describe('WaldeEvent', () => {
  it('brands a definition under a registered symbol', () => {
    expect(EVENT_BRAND).toBe(Symbol.for('walde.task.event'));
  });

  it('accepts a well-formed application event name and refuses a malformed one', () => {
    for (const name of ['lead.created', 'order-paid', 'a', 'e2.fired', 'x-y.z9', 'n'.repeat(64)]) {
      expect(isWaldeEventName(name)).toBe(true);
    }
    for (const name of ['', 'Lead.created', '1lead', 'lead..created', 'lead.created.', 'lead_created', '-lead', 'lead ', 'n'.repeat(65), '.lead', 'lead..x']) {
      expect(isWaldeEventName(name)).toBe(false);
    }
    expect(EVENT_NAME_PATTERN.source).toBe('^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$');
    expect(EVENT_NAME_MAX_LENGTH).toBe(64);
  });

  it('reserves the notification. and walde. prefixes to the platform', () => {
    expect(RESERVED_OP_PREFIXES).toEqual(['notification.', 'walde.']);
    for (const name of ['notification.admin', 'walde.schedule.tick', 'walde.probe', 'walde.x.y']) {
      expect(isWaldeEventName(name)).toBe(false);
    }
    // The prefix alone is not a reserved name: it is an application event name of its own.
    expect(isWaldeEventName('notification')).toBe(true);
    expect(isWaldeEventName('walde')).toBe(true);
    expect(reservedOpPrefixOf('walde.schedule.tick')).toBe('walde.');
    expect(reservedOpPrefixOf('notification.admin')).toBe('notification.');
    expect(reservedOpPrefixOf('lead.created')).toBeUndefined();
  });

  it('lets a task subscribe to the events of WhatsApp and of Stripe, and to no other name of the platform', () => {
    expect(PLATFORM_EVENT_NAMES).toEqual(['walde.whatsapp.message', 'walde.whatsapp.status', ...STRIPE_EVENT_TYPES.map(stripeEventName)]);
    for (const name of [...PLATFORM_EVENT_NAMES, 'lead.created']) {
      expect(isSubscribableEventName(name)).toBe(true);
    }
    for (const name of ['walde.schedule.tick', 'walde.probe', 'walde.whatsapp', 'walde.whatsapp.message.v2', 'walde.stripe', 'walde.stripe.payout.paid', 'walde.stripe.payment_intent.succeeded', 'notification.admin', 'Lead', 7, undefined]) {
      expect(isSubscribableEventName(name)).toBe(false);
    }
    // They are no application events, so a project neither defines nor publishes them.
    expect(PLATFORM_EVENT_NAMES.some((name) => isWaldeEventName(name))).toBe(false);
  });

  it('tells a definition from a hand-written literal by its brand', () => {
    const schema = { safeParse: (raw: unknown) => ({ success: true as const, data: raw }) };
    const definition: WaldeEventDefinition<{ leadId: string }> = { [EVENT_BRAND]: true, name: 'lead.created', payload: schema };

    expect(isWaldeEventDefinition(definition)).toBe(true);
    expect(isWaldeEventDefinition({ name: 'lead.created', payload: schema })).toBe(false);
    expect(isWaldeEventDefinition(null)).toBe(false);
  });

  it('extracts the payload type of a definition', () => {
    type LeadCreated = WaldeEventDefinition<{ leadId: string }>;
    const payload: WaldeEvent.Payload<LeadCreated> = { leadId: 'l-1' };
    expect(payload.leadId).toBe('l-1');
  });
});

/**
 * `WaldeEvent.define` (spec issues/2026-12-15-scheduled-event-triggers,
 * part 3): a definition is frozen plain data carrying the brand, the name
 * and the structural schema, and nothing of the platform.
 */
describe('WaldeEvent.define', () => {
  const schema = { safeParse: (raw: unknown) => ({ success: true as const, data: raw as { leadId: string } }) };

  it('builds a frozen definition: the brand, the name and the schema as it was given', () => {
    const definition = WaldeEvent.define({ name: 'lead.created', payload: schema });

    expect(definition.name).toBe('lead.created');
    expect(definition.payload).toBe(schema);
    expect((definition as Record<PropertyKey, unknown>)[EVENT_BRAND]).toBe(true);
    expect(isWaldeEventDefinition(definition)).toBe(true);
    expect(Object.isFrozen(definition)).toBe(true);
    expect(Reflect.ownKeys(definition).map(String).sort()).toEqual([String(EVENT_BRAND), 'name', 'payload']);
  });

  it('answers the payload type the schema infers', () => {
    const definition = WaldeEvent.define({ name: 'lead.created', payload: schema });
    const payload: WaldeEvent.Payload<typeof definition> = { leadId: 'l-1' };

    expect(payload.leadId).toBe('l-1');
  });

  it('refuses a name of a prefix reserved to the platform, naming the prefix', () => {
    expect(() => WaldeEvent.define({ name: 'notification.admin', payload: schema })).toThrowError(WaldeValidationError);
    expect(() => WaldeEvent.define({ name: 'walde.probe', payload: schema })).toThrowError(
      'The event name "walde.probe" is reserved to the platform; the prefixes notification. and walde. belong to the platform.',
    );
  });

  it('refuses a malformed name with the rule it breaks', () => {
    for (const name of ['', 'Lead.created', '1lead', 'lead..created', 'n'.repeat(65), 'lead_created']) {
      expect(() => WaldeEvent.define({ name, payload: schema })).toThrowError(WaldeValidationError);
    }
    expect(() => WaldeEvent.define({ name: 'Lead.created', payload: schema })).toThrowError(
      'The event name "Lead.created" is not a valid event name; an event name matches ^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$ and is at most 64 characters.',
    );
    expect(() => WaldeEvent.define({ name: undefined as unknown as string, payload: schema })).toThrowError(WaldeValidationError);
  });

  it('refuses a definition that carries no schema to validate a payload with', () => {
    for (const payload of [undefined, null, 'schema', { parse: () => ({ success: true }) }]) {
      expect(() => WaldeEvent.define({ name: 'lead.created', payload: payload as unknown as typeof schema })).toThrowError(WaldeValidationError);
    }
    expect(() => WaldeEvent.define({ name: 'lead.created', payload: undefined as unknown as typeof schema })).toThrowError(
      'The event "lead.created" declares no payload schema; pass the schema of its payload as `payload`, as a zod schema.',
    );
  });

  it('refuses the events a task may subscribe to as well, which the platform defines', () => {
    for (const name of PLATFORM_EVENT_NAMES) {
      expect(() => WaldeEvent.define({ name, payload: schema })).toThrowError(`The event name "${name}" is reserved to the platform`);
      expect(definePlatformEvent({ name, payload: schema }).name).toBe(name);
    }
    expect(() => definePlatformEvent({ name: 'walde.probe', payload: schema })).toThrowError(WaldeValidationError);
  });

  it('is a value the entry points export, beside its type-level companion', () => {
    expect(typeof WaldeEvent.define).toBe('function');
  });

});

/**
 * `readEventPayload` (spec issues/2026-12-15-scheduled-event-triggers, part
 * 3): what `events().emit` reads a publication with. The payload is
 * validated before it reaches the bus, and what the envelope carries is the
 * parsed value.
 */
describe('readEventPayload', () => {
  function schema<TData>(parse: (raw: unknown) => TData): { safeParse: (raw: unknown) => { success: true; data: TData } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } } {
    return {
      safeParse(raw: unknown) {
        if (typeof raw === 'object' && raw !== null && !Array.isArray(raw) && typeof (raw as { leadId?: unknown }).leadId === 'string') {
          return { success: true, data: parse(raw) };
        }
        return { success: false, error: { issues: [{ path: ['leadId'], message: 'Invalid input: expected string, received number' }] } };
      },
    };
  }

  it('answers the payload the schema parsed, so a default or a transform reaches every subscriber', () => {
    const definition = WaldeEvent.define({ name: 'lead.created', payload: schema((raw) => ({ ...raw, normalized: true })) });

    const read = readEventPayload(definition, { leadId: 'l-1' });

    expect(read).toEqual({ ok: true, data: { leadId: 'l-1', normalized: true } });
  });

  it('refuses a payload the schema refuses, with its issues and a message that names the event', () => {
    const definition = WaldeEvent.define({ name: 'lead.created', payload: schema((raw) => raw) });

    const read = readEventPayload(definition, { leadId: 7 });

    expect(read).toEqual({
      ok: false,
      message: 'The payload of the event "lead.created" fails its schema: Invalid input: leadId (Invalid input: expected string, received number)',
      issues: [{ path: ['leadId'], message: 'Invalid input: expected string, received number' }],
    });
  });

  it('refuses a payload that is not a plain object before the schema reads it, and one that does not parse to one', () => {
    const definition = WaldeEvent.define({ name: 'lead.created', payload: schema((raw) => raw) });

    for (const payload of [undefined, null, 'l-1', 7, ['l-1']]) {
      expect(readEventPayload(definition, payload)).toEqual({
        ok: false,
        message: 'The payload of the event "lead.created" is not a plain object; an event payload is a JSON object.',
        issues: [],
      });
    }
    const toNull = WaldeEvent.define({ name: 'lead.created', payload: { safeParse: () => ({ success: true as const, data: null }) } });
    expect(readEventPayload(toNull, {})).toMatchObject({ ok: false, message: 'The payload of the event "lead.created" does not parse to a plain object; an event payload is a JSON object.' });
  });

  it('refuses a payload over sixty-four KiB serialized, and one the schema throws on', () => {
    const large = WaldeEvent.define({ name: 'lead.created', payload: { safeParse: (raw: unknown) => ({ success: true as const, data: raw }) } });
    const oversized = { leadId: 'x'.repeat(EVENT_DATA_MAX_BYTES) };

    expect(readEventPayload(large, oversized)).toEqual({
      ok: false,
      message: `The payload of the event "lead.created" exceeds ${EVENT_DATA_MAX_BYTES} bytes serialized; an event payload is at most ${EVENT_DATA_MAX_BYTES} bytes.`,
      issues: [],
    });
    expect(readEventPayload(large, { leadId: 'ok' })).toEqual({ ok: true, data: { leadId: 'ok' } });

    const throwing = WaldeEvent.define({ name: 'lead.created', payload: { safeParse: (): never => { throw new Error('schema exploded'); } } });
    expect(readEventPayload(throwing, {})).toEqual({ ok: false, message: 'The payload of the event "lead.created" fails its schema: schema exploded', issues: [] });
  });
});
