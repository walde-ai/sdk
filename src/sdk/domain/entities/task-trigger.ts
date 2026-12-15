import type { TaskTriggerSource } from './task-invocation';

/**
 * The kinds of trigger the production surface accepts today. `http-api` is
 * the only one: a Task reached through the site's API Gateway.
 */
export type TriggerKind = TaskTriggerSource['kind'];

/**
 * The brand a trigger descriptor carries under this key. It marks a value as
 * created by a `WaldeTrigger` factory, the way `WaldeEnv` brands its
 * declarations, so the push can refuse a hand-written `{ kind }` literal.
 */
export const TRIGGER_BRAND: unique symbol = Symbol.for('walde.task.trigger');

/**
 * A triggering condition declared on a Task. The kind is a string so an
 * isolated test can declare a kind of its own; the production kinds are
 * `TriggerKind`.
 */
export interface WaldeTrigger<K extends string = TriggerKind> {
  readonly [TRIGGER_BRAND]: true;
  readonly kind: K;
}

export interface WaldeTriggerBuilder {
  /** The Task is reached through the site's API Gateway, at `/_walde/api/<task-name>`. */
  httpApi(): WaldeTrigger<'http-api'>;
}

/**
 * Authoring helpers for the `triggers` of a Task. Every descriptor is frozen
 * plain data: nothing about it needs reflection or decorators.
 */
export const WaldeTrigger: WaldeTriggerBuilder = Object.freeze({
  httpApi(): WaldeTrigger<'http-api'> {
    const trigger: WaldeTrigger<'http-api'> = { [TRIGGER_BRAND]: true, kind: 'http-api' };
    return Object.freeze(trigger);
  },
});
