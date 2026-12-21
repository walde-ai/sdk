import type { BaseTriggerSource, TaskTriggerSource } from './task-invocation';
import type { WaldeScheduleSpec } from './schedule-spec';
import type { WaldeEventDefinition } from './walde-event';

/**
 * The kinds of trigger the production surface accepts: a Task reached
 * through the site's API Gateway, a schedule that puts a tick on the Task's
 * queue, and an event name the Task subscribes to.
 */
export type TriggerKind = TaskTriggerSource['kind'];

/** The kinds whose work reaches the Task through a queue the platform owns, each under an id the Task gives it. */
export type IdentifiedTriggerKind = Extract<TriggerKind, 'schedule' | 'event'>;

/**
 * The brand a trigger descriptor carries under this key. It marks a value as
 * created by a `WaldeTrigger` factory, the way `WaldeEnv` brands its
 * declarations, so the push can refuse a hand-written `{ kind }` literal.
 */
export const TRIGGER_BRAND: unique symbol = Symbol.for('walde.task.trigger');

/**
 * The key of a trigger's phantom payload. The member is required on the
 * type and written by nothing at run time: it ties a trigger to the input
 * its source delivers, so a schedule with a static input cannot be declared
 * on a Task whose source carries none, and a payload-less schedule cannot be
 * declared on a Task with input. An optional member would have allowed both.
 */
export const TRIGGER_PAYLOAD: unique symbol = Symbol.for('walde.task.trigger.payload');

/**
 * A triggering condition declared on a Task. The kind is a string so an
 * isolated test can declare a kind of its own; the production kinds are
 * `TriggerKind`. `TInput` is the input the trigger delivers, which the
 * `triggers` member of `WaldeTask` checks against the Task's sources.
 */
export interface WaldeTrigger<K extends string = TriggerKind, TInput = never> {
  readonly [TRIGGER_BRAND]: true;
  readonly kind: K;
  readonly [TRIGGER_PAYLOAD]: TInput;
}

/**
 * A trigger a Task identifies by an `id`: one of the two queued kinds. The
 * id names the schedule of a schedule trigger and the message group of its
 * ticks; it is immutable in its kind and, for an event, in its event name.
 */
export interface IdentifiedTrigger<K extends IdentifiedTriggerKind, TInput = never> extends WaldeTrigger<K, TInput> {
  readonly id: string;
}

/**
 * A schedule value as the SDK's schedule builder produces it: branded, and
 * carrying the spec of the rule `validateScheduleSpec` applies and, after
 * `withInput`, the static input. A schedule without one delivers `undefined`,
 * never `never`: `undefined` is not assignable to a Task's input, which is
 * what keeps a payload-less schedule off a Task with input.
 */
export interface WaldeScheduleValue<TInput = undefined> {
  readonly [SCHEDULE_BRAND]: true;
  readonly spec: WaldeScheduleSpec;
  readonly input?: TInput;
}

/** The brand of a schedule value built by the SDK's schedule builder. */
export const SCHEDULE_BRAND: unique symbol = Symbol.for('walde.task.schedule');

/** A schedule trigger, as `WaldeTrigger.schedule(id, schedule)` builds it. */
export interface WaldeScheduleTrigger<TInput = undefined> extends IdentifiedTrigger<'schedule', TInput> {
  readonly schedule: WaldeScheduleValue<TInput>;
}

/** An event trigger, as `WaldeTrigger.event(id, definition)` builds it: a subscription to the definition's event name. */
export interface WaldeEventTrigger<TInput = never> extends IdentifiedTrigger<'event', TInput> {
  readonly event: WaldeEventDefinition<TInput>;
}

/**
 * What a Task's `triggers` may hold, given the sources the Task may be
 * started by and the input the Task takes. The type is distributive over the
 * sources: each trigger must be of a kind one of the sources names, and must
 * deliver the input that source declares, or the Task's input when the source
 * is untyped (`never`) or declares none, as the HTTP source does.
 */
export type TaskTrigger<
  TSource extends BaseTriggerSource<string, unknown> = TaskTriggerSource,
  TInput = undefined,
> = TSource extends BaseTriggerSource<infer K, unknown>
  ? WaldeTrigger<K, TSource extends { readonly input: infer TSourceInput } ? ([TSourceInput] extends [never] ? TInput : TSourceInput) : TInput>
  : never;

export interface WaldeTriggerBuilder {
  /** The Task is reached through the site's API Gateway, at `/_walde/api/<task-name>`. */
  httpApi(): WaldeTrigger<'http-api', never>;
  /**
   * The Task runs when the schedule says so. `id` names the schedule and
   * the message group of its ticks, so it is the trigger's identity on the
   * platform: one to thirty lowercase letters, digits or dashes, never
   * starting or ending with a dash, and unique inside the Task. The push
   * refuses an id that breaks the rule.
   */
  schedule<TInput = undefined>(id: string, schedule: WaldeScheduleValue<TInput>): WaldeScheduleTrigger<TInput>;
  /**
   * The Task runs when an event of the definition's name is published on
   * the site. `id` is the trigger's identity on the platform, under the
   * same rule as a schedule's, and is immutable in its event name; the
   * runtime routes a delivered event to the trigger by that name. The
   * definition must have been built by `WaldeEvent.define`, and its
   * payload is the input the handler receives: the compiler checks that
   * it is the input of the Task's event source.
   */
  event<TInput = never>(id: string, definition: WaldeEventDefinition<TInput>): WaldeEventTrigger<TInput>;
}

/**
 * Authoring helpers for the `triggers` of a Task. Every descriptor is frozen
 * plain data: nothing about it needs reflection or decorators.
 */
export const WaldeTrigger: WaldeTriggerBuilder = Object.freeze({
  httpApi(): WaldeTrigger<'http-api', never> {
    // The phantom payload is a type-level member alone: nothing writes it.
    const trigger = { [TRIGGER_BRAND]: true, kind: 'http-api' } as WaldeTrigger<'http-api', never>;
    return Object.freeze(trigger);
  },
  schedule<TInput = undefined>(id: string, schedule: WaldeScheduleValue<TInput>): WaldeScheduleTrigger<TInput> {
    const trigger = { [TRIGGER_BRAND]: true, kind: 'schedule', id, schedule } as WaldeScheduleTrigger<TInput>;
    return Object.freeze(trigger);
  },
  event<TInput = never>(id: string, definition: WaldeEventDefinition<TInput>): WaldeEventTrigger<TInput> {
    const trigger = { [TRIGGER_BRAND]: true, kind: 'event', id, event: definition } as WaldeEventTrigger<TInput>;
    return Object.freeze(trigger);
  },
});

/**
 * The route names an `http-api` task cannot take. API Gateway answers the
 * root-level paths `/ping` and `/sping` itself, as its health check (`200
 * Healthy Connection`), before any route is matched, so a task named `Ping`
 * or `Sping` would deploy and never be invoked. The platform's deploy
 * refuses the same names (`RESERVED_HTTP_API_ROUTE_NAMES` in the API's
 * `validate-deploy-manifest.ts`).
 */
export const RESERVED_HTTP_API_ROUTE_NAMES: readonly string[] = Object.freeze(['ping', 'sping']);

/**
 * Why an `http-api` task cannot be named `routeName`, or `null` when it can.
 * The sentence names the task by its route and says what to do.
 */
export function reservedHttpApiRouteReason(routeName: string): string | null {
  if (!RESERVED_HTTP_API_ROUTE_NAMES.includes(routeName)) {
    return null;
  }
  return `the route name "${routeName}" is reserved: API Gateway answers /${routeName} itself as its health check, so the task would never be invoked. Rename the task (for example "${routeName}-status").`;
}
