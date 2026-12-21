import type { Result } from '@/std';

import type { NotificationTarget } from './notification-target';
import type { WaldeCloudEventEnvelope } from './walde-cloud-event';
import type { WaldeEventDefinition } from './walde-event';
import type { BaseTriggerSource, HttpApiTriggerSource, TaskInvocationEvent, TaskTriggerSource } from './task-invocation';

/**
 * The specialization of a Task: a plain `task`, or an `api` that is reached
 * over HTTP.
 */
export type TaskKind = 'task' | 'api';

/**
 * What identifies one execution of a Task.
 */
export interface TaskExecution {
  readonly id: string;
  readonly taskName: string;
  readonly taskKind: TaskKind;
}

/**
 * The structured logger a Task writes through. Each method emits one line
 * carrying the message and, when given, the caller's fields; the system
 * fields of the line (the execution, the Task, the trigger) cannot be
 * overwritten.
 */
export interface ITaskLogger {
  debug(message: string): void;
  debug(message: string, fields: Readonly<Record<string, unknown>>): void;
  info(message: string): void;
  info(message: string, fields: Readonly<Record<string, unknown>>): void;
  warn(message: string): void;
  warn(message: string, fields: Readonly<Record<string, unknown>>): void;
  error(message: string): void;
  error(message: string, fields: Readonly<Record<string, unknown>>): void;
}

/** The terminal step of a publish: it resolves to a `Result` whose error is any `Error`. */
export interface ITaskPublishResolution {
  resolve(): Promise<Result<void, Error>>;
}

/** The publish step of a notification: `.push()` yields the terminal future. */
export interface ITaskNotificationPush {
  push(): ITaskPublishResolution;
}

/** The chain of a notification: `.to([...targets])` selects the destinations. */
export interface ITaskNotificationChain {
  to(targets: readonly NotificationTarget[]): ITaskNotificationPush;
}

/** The chain of a raw event: `.emit()` yields the terminal future. */
export interface ITaskEventChain {
  emit(): ITaskPublishResolution;
}

/**
 * The application events of the site. `.emit(definition, payload)`
 * validates the payload against the event's schema at once — a refusal
 * throws `WaldeValidationError` naming the event — and yields the terminal
 * future, whose `resolve()` answers whether the site's topic accepted the
 * event and nothing about its subscribers.
 */
export interface ITaskEvents {
  emit<TPayload>(definition: WaldeEventDefinition<TPayload>, payload: TPayload): ITaskPublishResolution;
}

/**
 * The outbound surface of a running Task: the site's event bus. `WaldeCloud`,
 * the entity `MakeWaldeCloud()` returns, implements it, so `context.cloud`
 * offers the documented chains unchanged. Stores and user pools are reached
 * through `this.cloud()`, typed from the Task's `permissions`.
 */
export interface ITaskCloud {
  notification(params: { title: string; body: string }): ITaskNotificationChain;
  event(envelope: WaldeCloudEventEnvelope): ITaskEventChain;
  events(): ITaskEvents;
}

/**
 * What a Task reads while it runs: the execution it belongs to, the event
 * that caused it, a logger, and the outbound cloud surface. The runtime
 * binds one frozen context per invocation and tears it down afterwards.
 */
export interface TaskContext<TSource extends BaseTriggerSource<string, unknown> = TaskTriggerSource> {
  readonly execution: TaskExecution;
  readonly event: TaskInvocationEvent<TSource>;
  readonly logger: ITaskLogger;
  readonly cloud: ITaskCloud;
}

/** The context of an `api` Task: its event source is always the HTTP request. */
export type ApiTaskContext = TaskContext<HttpApiTriggerSource>;
