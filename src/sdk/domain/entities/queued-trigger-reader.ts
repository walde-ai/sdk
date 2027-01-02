import { type Result, err, ok } from '@/std';

import { resolveLocalTime } from './resolve-local-time';
import { type OnceScheduleSpec, type WaldeScheduleSpec, validateScheduleSpec } from './schedule-spec';
import { type IdentifiedTriggerKind, SCHEDULE_BRAND, TRIGGER_BRAND } from './task-trigger';
import {
  EVENT_NAME_MAX_LENGTH, EVENT_NAME_PATTERN, RESERVED_OP_PREFIXES, type WaldeEventDefinition, isPlatformEventName, isSubscribableEventName, isWaldeEventDefinition, isWaldeEventName,
  reservedOpPrefixOf,
} from './walde-event';

/** A trigger id: one to thirty lowercase letters, digits or dashes that never start or end with a dash. */
export const TRIGGER_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$/;

/** How far ahead a `once` schedule must lie when it is pushed: the deploy takes a few minutes to create the schedule. */
export const ONCE_SCHEDULE_MIN_LEAD_MS = 5 * 60 * 1000;

/** A member of `triggers` that a `WaldeTrigger` factory built, whatever was passed to the factory. */
export interface DeclaredTrigger extends Readonly<Record<string, unknown>> {
  readonly kind: string;
}

export interface DeclaredScheduleTrigger {
  readonly id: string;
  readonly schedule: WaldeScheduleSpec;
  /** The static input, or null without one. */
  readonly input: Readonly<Record<string, unknown>> | null;
}

export interface DeclaredEventTrigger {
  readonly id: string;
  readonly event: WaldeEventDefinition;
}

/** Why a trigger cannot be published. */
export interface TriggerProblem {
  /** The rest of a sentence that begins with who declares the trigger, such as `The workflow`. */
  readonly problem: string;
  readonly details: Readonly<Record<string, unknown>>;
}

export interface QueuedTriggerReaderParams {
  /** What declares the triggers, as the messages call it. */
  readonly owner: 'task' | 'workflow';
  /** The instant the schedule rules are read at. */
  readonly now: () => Date;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The brand a value carries under a symbol, which a string-keyed record cannot be indexed by. */
function hasBrand(value: Readonly<Record<string, unknown>>, brand: symbol): boolean {
  return (value as Record<PropertyKey, unknown>)[brand] === true;
}

/** Whether a `WaldeTrigger` factory built the entry. A literal is no trigger, because nothing checks it against the rules of its kind. */
export function isDeclaredTrigger(entry: unknown): entry is DeclaredTrigger {
  return isRecord(entry) && hasBrand(entry, TRIGGER_BRAND) && typeof entry.kind === 'string';
}

function describe(value: unknown): string {
  if (value === undefined) {
    return 'nothing';
  }
  return typeof value === 'string' ? `"${value}"` : `${typeof value} ${String(value)}`;
}

function refuse(problem: string, details: TriggerProblem['details']): Result<never, TriggerProblem> {
  return err({ problem, details });
}

/**
 * `QueuedTriggerReader` reads the schedule and event triggers of one task or
 * workflow, and the ids of the other triggers of a workflow. It holds the rules that both
 * share: the ids, unique inside the owner, the schedules and the event names.
 * What a trigger delivers is for the owner to check.
 */
export class QueuedTriggerReader {
  private readonly seenIds = new Set<string>();

  constructor(private readonly params: QueuedTriggerReaderParams) {}

  /** A schedule that `WaldeSchedule` built, whose spec passes the rule that the platform applies again. */
  readSchedule(entry: DeclaredTrigger): Result<DeclaredScheduleTrigger, TriggerProblem> {
    const id = this.readId(entry, 'schedule');
    if (id.isErr()) {
      return id;
    }
    const details = { triggerKind: 'schedule', triggerId: id.value };
    const { schedule } = entry;
    if (!isRecord(schedule) || !hasBrand(schedule, SCHEDULE_BRAND)) {
      return refuse(
        `declares the trigger "${id.value}" without a schedule built by WaldeSchedule; declare it with WaldeTrigger.schedule("${id.value}", WaldeSchedule...)`,
        details,
      );
    }
    const validation = validateScheduleSpec(schedule.spec);
    if (!validation.ok) {
      return refuse(`declares the trigger "${id.value}" whose "${validation.field}" ${validation.message}.`, { ...details, field: validation.field });
    }
    const { spec } = validation;
    const onceProblem = spec.type === 'once' ? this.onceProblem(id.value, spec) : null;
    if (onceProblem !== null) {
      return err(onceProblem);
    }
    if (schedule.input === undefined) {
      return ok({ id: id.value, schedule: spec, input: null });
    }
    return isRecord(schedule.input)
      ? ok({ id: id.value, schedule: spec, input: schedule.input })
      : refuse(`declares the trigger "${id.value}" with a static input that is not a JSON object; an input is a plain object.`, details);
  }

  /** An event that `WaldeEvent` defined, or for a task one that the platform publishes. */
  readEvent(entry: DeclaredTrigger): Result<DeclaredEventTrigger, TriggerProblem> {
    const id = this.readId(entry, 'event');
    if (id.isErr()) {
      return id;
    }
    const details = { triggerKind: 'event', triggerId: id.value };
    const { event } = entry;
    if (!isWaldeEventDefinition(event)) {
      return refuse(
        `declares the trigger "${id.value}" without an event built by WaldeEvent; declare it with WaldeTrigger.event("${id.value}", WaldeEvent.define({...}))`,
        details,
      );
    }
    const name: unknown = event.name;
    if (this.params.owner === 'workflow' && isPlatformEventName(name)) {
      return refuse(
        `declares the trigger "${id.value}" with the event "${name}"; only a task can subscribe to it, with a trigger of its own.`,
        { ...details, eventName: name },
      );
    }
    const allowed = this.params.owner === 'task' ? isSubscribableEventName(name) : isWaldeEventName(name);
    if (!allowed) {
      return refuse(
        typeof name === 'string' && reservedOpPrefixOf(name) !== undefined
          ? `declares the trigger "${id.value}" with the reserved event name "${name}"; the prefixes ${RESERVED_OP_PREFIXES.join(' and ')} belong to the platform.`
          : `declares the trigger "${id.value}" with an invalid event name ${describe(name)}; an event name matches ${EVENT_NAME_PATTERN.source} and is at most ${EVENT_NAME_MAX_LENGTH} characters.`,
        { ...details, eventName: name },
      );
    }
    return ok({ id: id.value, event });
  }

  /** The command of a `whatsapp` trigger, which is its id. */
  readCommand(entry: DeclaredTrigger): Result<string, TriggerProblem> {
    return this.readId(entry, 'whatsapp');
  }

  /** The id of a `conversation` trigger. */
  readConversationId(entry: DeclaredTrigger): Result<string, TriggerProblem> {
    return this.readId(entry, 'conversation');
  }

  private readId({ id }: DeclaredTrigger, kind: IdentifiedTriggerKind | 'whatsapp' | 'conversation'): Result<string, TriggerProblem> {
    const details = { triggerKind: kind, triggerId: id };
    if (typeof id !== 'string' || !TRIGGER_ID_PATTERN.test(id)) {
      return refuse(
        `declares ${kind === 'event' ? 'an' : 'a'} ${kind} trigger with an invalid id ${describe(id)}; an id is 1 to 30 lowercase letters, digits or dashes that never start or end with a dash.`,
        details,
      );
    }
    if (this.seenIds.has(id)) {
      return refuse(`declares the trigger id "${id}" more than once; two triggers of one ${this.params.owner} never share an id.`, details);
    }
    this.seenIds.add(id);
    return ok(id);
  }

  /** The platform never creates a schedule whose instant is past, so it must lie ahead by the time the deploy takes. */
  private onceProblem(id: string, { local, timeZone, instant }: OnceScheduleSpec): TriggerProblem | null {
    const details = { triggerKind: 'schedule', triggerId: id };
    const resolution = resolveLocalTime(local, timeZone);
    if (resolution.kind !== 'instant') {
      const fault = resolution.kind === 'non-existent' ? 'does not exist in' : 'occurs twice in';
      return { problem: `declares the trigger "${id}", which runs once at the wall time "${local}" that ${fault} "${timeZone}"; choose another time.`, details };
    }
    const leadMs = Date.parse(instant) - this.params.now().getTime();
    if (leadMs < ONCE_SCHEDULE_MIN_LEAD_MS) {
      const fault = leadMs <= 0 ? 'already past' : 'less than five minutes ahead';
      return { problem: `declares the trigger "${id}", which runs once at an instant ${fault}; update or remove it.`, details: { ...details, instant } };
    }
    return null;
  }
}
