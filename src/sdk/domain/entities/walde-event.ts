import { WaldeValidationError } from '@/sdk/domain/errors';
import { formatIssueList } from './input-issues';
import { EVENT_DATA_MAX_BYTES, PLATFORM_EVENT_NAMES } from './walde-cloud-event';
import type { ApplicationEventData } from './walde-cloud-event';
import type { WaldeInputIssue, WaldeInputSchema, WaldeInputSchemaResult } from './task-input';

/**
 * An application event, as a project defines it once and subscribes to or
 * publishes anywhere. A definition is identified by its name alone: the
 * platform sees no schema and versions none, so a change a subscriber
 * deployed from an earlier push would refuse takes a new name.
 */

/** The brand a definition carries, which tells a value built by `WaldeEvent.define` from a hand-written `{ name }` literal. */
export const EVENT_BRAND: unique symbol = Symbol.for('walde.task.event');

/**
 * An event name: lowercase letters and digits in dot- or dash-separated
 * groups, starting with a letter, at most sixty-four characters.
 */
export const EVENT_NAME_PATTERN = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;

export const EVENT_NAME_MAX_LENGTH = 64;

/** The largest serialized `data` an envelope carries, re-exported beside the event that enforces it on a publication. */
export { EVENT_DATA_MAX_BYTES } from './walde-cloud-event';

/** The events of the platform that a Task may subscribe to, re-exported beside the rule that admits them. */
export { PLATFORM_EVENT_NAMES } from './walde-cloud-event';

/**
 * The op prefixes reserved to the platform: the notifications and the
 * platform's own events, the schedule tick among them. An application event
 * name never starts with one of them.
 */
export const RESERVED_OP_PREFIXES: readonly string[] = Object.freeze(['notification.', 'walde.']);

/**
 * A frozen event definition: the brand, the name, and the structural schema
 * of the payload. The schema is structural (`WaldeInputSchema`), so the SDK
 * never imports zod: the parse runs against the zod copy in the project's
 * cloud package.
 */
export interface WaldeEventDefinition<TPayload = unknown> {
  readonly [EVENT_BRAND]: true;
  readonly name: string;
  readonly payload: WaldeInputSchema<TPayload>;
}

/** Whether `name` is a well-formed name of an application event, which a project defines, publishes, and subscribes to. */
export function isWaldeEventName(name: unknown): name is string {
  return typeof name === 'string'
    && name.length > 0
    && name.length <= EVENT_NAME_MAX_LENGTH
    && EVENT_NAME_PATTERN.test(name)
    && !RESERVED_OP_PREFIXES.some((prefix) => name.startsWith(prefix));
}

/** Whether `name` is one of the platform's own events that a Task may subscribe to. */
export function isPlatformEventName(name: unknown): name is string {
  return typeof name === 'string' && PLATFORM_EVENT_NAMES.includes(name);
}

/** Why the SDK refuses to publish an event of the platform. */
export function platformEventRefusalOf(name: string): string {
  return `The event "${name}" belongs to the platform; the SDK refuses to publish it, and a task can only subscribe to it.`;
}

/** Whether a Task may subscribe to `name`: an application event, or one of `PLATFORM_EVENT_NAMES`. */
export function isSubscribableEventName(name: unknown): name is string {
  return isWaldeEventName(name) || isPlatformEventName(name);
}

/** The reserved prefix `op` starts with, or undefined for an application event. */
export function reservedOpPrefixOf(op: string): string | undefined {
  return RESERVED_OP_PREFIXES.find((prefix) => op.startsWith(prefix));
}

/** Whether a value is a definition `WaldeEvent.define` built. */
export function isWaldeEventDefinition(value: unknown): value is WaldeEventDefinition<unknown> {
  return typeof value === 'object' && value !== null && (value as Record<PropertyKey, unknown>)[EVENT_BRAND] === true;
}

/** What `WaldeEvent.define` takes: the event's name and the schema of its payload. */
export interface WaldeEventDefinitionInput<TPayload = unknown> {
  readonly name: string;
  readonly payload: WaldeInputSchema<TPayload>;
}

/**
 * `WaldeEvent`: the factory of a definition, and the type-level companion
 * of one. `WaldeEvent.define({ name, payload })` is called once per event,
 * anywhere in the cloud package; `WaldeEvent.Payload<D>` is the payload a
 * definition `D` describes.
 */
export namespace WaldeEvent {
  export type Payload<D> = D extends WaldeEventDefinition<infer TPayload> ? TPayload : never;

  /**
   * Defines an application event once: its name, which identifies it on
   * the bus, and the schema of its payload, which validates a publication
   * and is shared by every subscriber. The definition is frozen plain
   * data; the publisher and every subscriber import it as a value, so
   * they share one schema and one type with no registry to keep in sync.
   *
   * The name is validated here, once for every use: it must be
   * well-formed and must not start with a prefix reserved to the
   * platform, or the call throws `WaldeValidationError`.
   */
  export function define<TPayload>(input: WaldeEventDefinitionInput<TPayload>): WaldeEventDefinition<TPayload> {
    if (!isWaldeEventName(input.name)) {
      const reserved = typeof input.name === 'string' ? reservedOpPrefixOf(input.name) : undefined;
      if (reserved !== undefined) {
        throw new WaldeValidationError(
          `The event name "${input.name}" is reserved to the platform; the prefixes ${RESERVED_OP_PREFIXES.join(' and ')} belong to the platform.`,
          { eventName: input.name, reservedPrefix: reserved },
        );
      }
      throw new WaldeValidationError(
        `The event name "${String(input.name)}" is not a valid event name; an event name matches ${EVENT_NAME_PATTERN.source} and is at most ${EVENT_NAME_MAX_LENGTH} characters.`,
        { eventName: input.name },
      );
    }
    const payload = input.payload as WaldeInputSchema<TPayload> | undefined;
    if (payload === null || payload === undefined || typeof payload !== 'object' || typeof payload.safeParse !== 'function') {
      throw new WaldeValidationError(
        `The event "${input.name}" declares no payload schema; pass the schema of its payload as \`payload\`, as a zod schema.`,
        { eventName: input.name },
      );
    }
    return Object.freeze({
      [EVENT_BRAND]: true as const,
      name: input.name,
      payload: input.payload,
    });
  }
}

/**
 * Defines an event that the platform publishes. The entry points of the SDK
 * do not export it: a project defines its own events with `WaldeEvent.define`,
 * which refuses these names.
 */
export function definePlatformEvent<TPayload>(input: WaldeEventDefinitionInput<TPayload>): WaldeEventDefinition<TPayload> {
  if (!isPlatformEventName(input.name)) {
    throw new WaldeValidationError(`The event "${input.name}" is not one of the platform's: ${PLATFORM_EVENT_NAMES.join(', ')}.`, { eventName: input.name });
  }
  return Object.freeze({ [EVENT_BRAND]: true as const, name: input.name, payload: input.payload });
}

/** What reading a payload against a definition's schema answers: the parsed payload, or a refusal with its issues. */
export type EventPayloadRead =
  | { readonly ok: true; readonly data: ApplicationEventData }
  | { readonly ok: false; readonly message: string; readonly issues: readonly WaldeInputIssue[] };

/**
 * Reads the payload of a publication against the definition's schema, as
 * `events().emit(definition, payload)` does when the future is created: an
 * event of the platform is refused, because no project defines one, a
 * payload that is not a plain object is refused before the schema sees it,
 * one the schema refuses is refused with its issues, and one that parses
 * to more than sixty-four KiB serialized is refused, since no queue would
 * carry it. The parsed value is what the envelope holds, so a transform or
 * a default of the schema reaches every subscriber.
 */
export function readEventPayload(definition: WaldeEventDefinition<unknown>, payload: unknown): EventPayloadRead {
  const refuse = (message: string, issues: readonly WaldeInputIssue[]): EventPayloadRead => ({ ok: false, message, issues });
  if (isPlatformEventName(definition.name)) {
    return refuse(platformEventRefusalOf(definition.name), []);
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return refuse(`The payload of the event "${definition.name}" is not a plain object; an event payload is a JSON object.`, []);
  }
  let parsed: WaldeInputSchemaResult<unknown>;
  try {
    parsed = definition.payload.safeParse(payload);
  } catch (error) {
    return refuse(`The payload of the event "${definition.name}" fails its schema: ${error instanceof Error ? error.message : String(error)}`, []);
  }
  if (parsed.success !== true) {
    const issues = parsed.error?.issues ?? [];
    return refuse(`The payload of the event "${definition.name}" fails its schema: Invalid input: ${formatIssueList(issues)}`, issues);
  }
  const data = parsed.data;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return refuse(`The payload of the event "${definition.name}" does not parse to a plain object; an event payload is a JSON object.`, []);
  }
  let serialized: string;
  try {
    serialized = JSON.stringify(data);
  } catch (error) {
    return refuse(`The payload of the event "${definition.name}" cannot be serialized: ${error instanceof Error ? error.message : String(error)}`, []);
  }
  // The byte length of the UTF-8 encoding, without Node's Buffer: the entity is browser-safe.
  if (new TextEncoder().encode(serialized).byteLength > EVENT_DATA_MAX_BYTES) {
    return refuse(`The payload of the event "${definition.name}" exceeds ${EVENT_DATA_MAX_BYTES} bytes serialized; an event payload is at most ${EVENT_DATA_MAX_BYTES} bytes.`, []);
  }
  return { ok: true, data: data as ApplicationEventData };
}
