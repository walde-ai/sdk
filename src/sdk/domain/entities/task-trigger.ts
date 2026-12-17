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
