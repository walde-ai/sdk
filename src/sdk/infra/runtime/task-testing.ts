import type { WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';
import type { ITaskLogger, TaskContext, TaskKind } from '@/sdk/domain/entities/task-context';
import { CLOUD_API_URL_PREFIX } from '@/sdk/domain/entities/cloud-api-path';
import { WaldeRawRequest } from '@/sdk/domain/entities/raw-request';
import type { BaseTriggerSource, EventTriggerSource, HttpApiTriggerSource, ScheduleTriggerSource, TaskInvocation, TaskInvocationEvent } from '@/sdk/domain/entities/task-invocation';
import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';
import { InvocationAdapterRegistry } from '@/sdk/domain/entities/invocation-adapter-registry';
import type { IInvocationAdapter, InvocationCompletionParams, InvocationDecodeResult } from '@/sdk/domain/ports/in/invocation-adapter';
import { OPEN_TASK_CALLER_GATE, type ITaskCallerGate } from '@/sdk/domain/ports/out/task-caller-gate';
import type { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';
import type { WaldeTask } from '@/sdk/domain/entities/task';
import { nodeDeclaredEnvironmentProvider } from './node-declared-environment-provider';
import { nodeTaskContextProvider } from './node-task-context-provider';
import { TaskRuntime } from './task-runtime';
import type { RuntimeTaskInstance, TaskRuntimeDependencies } from './task-runtime';
import type { TaskLoggerSeverity } from './json-task-logger';
import { WaldeCloudRelay } from '@/sdk/infra/futures/walde-cloud-future';
import type { DeadLetterForward, IDeadLetterForwarder } from '@/sdk/domain/ports/out/dead-letter-forwarder';
import { EventInvocationAdapter } from './event-invocation-adapter';
import type { QueuedAdapterSource, QueuedCompletionMeta, QueuedInvocationAdapter } from './queued-invocation';
import { ScheduleInvocationAdapter } from './schedule-invocation-adapter';

/**
 * A registry of adapters of any sources, the shape `invokeTask` accepts: the
 * adapters are matched by the shape of the raw event, not by the task's
 * sources, which the runtime authorizes separately.
 */
export type AnyInvocationAdapters = InvocationAdapterRegistry<BaseTriggerSource<string, unknown>, unknown, unknown>;
import { getActiveConfigurationSource } from '@/sdk/domain/ports/out/configuration-source';

/** One line a `RecordingTaskLogger` was asked to write. */
export interface RecordedTaskLogEntry {
  readonly severity: TaskLoggerSeverity;
  readonly message: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

/**
 * A logger that writes nothing and forgets nothing: a test reads back the
 * lines a handler emitted, with their severity and fields.
 */
export class RecordingTaskLogger implements ITaskLogger {
  private readonly recorded: RecordedTaskLogEntry[] = [];

  /** Every line written so far, in order, optionally of one severity. */
  entries(severity?: TaskLoggerSeverity): readonly RecordedTaskLogEntry[] {
    return this.recorded.filter((entry) => severity === undefined || entry.severity === severity);
  }

  /** The messages written so far, in order, optionally of one severity. */
  messages(severity?: TaskLoggerSeverity): readonly string[] {
    return this.entries(severity).map((entry) => entry.message);
  }

  clear(): void {
    this.recorded.length = 0;
  }

  debug(message: string, fields?: Readonly<Record<string, unknown>>): void {
    this.record('DEBUG', message, fields);
  }

  info(message: string, fields?: Readonly<Record<string, unknown>>): void {
    this.record('INFO', message, fields);
  }

  warn(message: string, fields?: Readonly<Record<string, unknown>>): void {
    this.record('WARN', message, fields);
  }

  error(message: string, fields?: Readonly<Record<string, unknown>>): void {
    this.record('ERROR', message, fields);
  }

  private record(severity: TaskLoggerSeverity, message: string, fields?: Readonly<Record<string, unknown>>): void {
    this.recorded.push(Object.freeze({ severity, message, fields: Object.freeze({ ...(fields ?? {}) }) }));
  }
}

/** A publisher that records every event and publishes nothing. */
class RecordingEventPublisher implements IEventPublisher {
  readonly published: WaldeCloudEvent[] = [];

  async publish(event: WaldeCloudEvent): Promise<void> {
    this.published.push(event);
  }
}

export interface CreateTaskContextParams<TSource extends BaseTriggerSource<string, unknown>> {
  /** The name the Task is deployed under. */
  readonly taskName: string;
  readonly taskKind: TaskKind;
  /** The trigger source the context presents as the cause of the execution. */
  readonly source: TSource;
  /** The id of the execution and of its event; `test-execution` when omitted. */
  readonly executionId?: string;
  /** When the event occurred; the moment of creation when omitted. */
  readonly occurredAt?: string;
  /** The publisher the context's notifications and events go through. */
  readonly publisher?: IEventPublisher;
  /** The tenant the context's notifications target; `test-tenant` when omitted. */
  readonly tenantId?: string;
  /** The site the context's application events are published for; `test-site` when omitted. */
  readonly siteId?: string;
}

/** A context whose logger can be read back in a test. */
export type RecordingTaskContext<TSource extends BaseTriggerSource<string, unknown>> = TaskContext<TSource> & {
  readonly logger: RecordingTaskLogger;
};

/**
 * Builds the context of one invocation by hand, for a handler called
 * directly: a recording logger, the trigger source given, and a cloud
 * surface over the publisher given — fakes, in a
 * test. Nothing is read from the process or from AWS.
 */
export function createTaskContext<TSource extends BaseTriggerSource<string, unknown>>(
  params: CreateTaskContextParams<TSource>,
): RecordingTaskContext<TSource> {
  const logger = new RecordingTaskLogger();
  const executionId = params.executionId ?? 'test-execution';
  const event: TaskInvocationEvent<TSource> = Object.freeze({
    id: executionId,
    occurredAt: params.occurredAt ?? new Date().toISOString(),
    source: Object.freeze({ ...params.source }),
  });
  const publisher = params.publisher ?? new RecordingEventPublisher();
  const tenantId = params.tenantId ?? 'test-tenant';
  const siteId = params.siteId ?? 'test-site';

  const context: RecordingTaskContext<TSource> = {
    execution: Object.freeze({ id: executionId, taskName: params.taskName, taskKind: params.taskKind }),
    event,
    logger,
    cloud: new WaldeCloudRelay(
      // An application event the handler publishes names the task as its
      // publisher, as the active execution would under the runtime.
      () => ({ publisher, tenantId, siteId, source: params.taskName }),
      () => getActiveConfigurationSource(),
    ),
  };
  return Object.freeze(context);
}

/** The raw event `invokeTask` hands the runtime when a test supplies none. */
interface SyntheticInvocationEvent<TSource extends BaseTriggerSource<string, unknown>> {
  readonly invocation: TaskInvocation<unknown, TSource>;
}

/** The adapter of a direct invocation: it recognizes its own event and completes with the outcome itself. */
class SyntheticInvocationAdapter<TSource extends BaseTriggerSource<string, unknown>>
  implements IInvocationAdapter<TSource, TaskExecutionOutcome<unknown>, Record<string, never>>
{
  readonly triggerKind: TSource['kind'];
  private readonly rawEvent: SyntheticInvocationEvent<TSource>;

  constructor(rawEvent: SyntheticInvocationEvent<TSource>) {
    this.rawEvent = rawEvent;
    this.triggerKind = rawEvent.invocation.event.source.kind;
  }

  canHandle(candidate: unknown): boolean {
    return candidate === this.rawEvent;
  }

  decode(): InvocationDecodeResult<TSource, Record<string, never>> {
    return { ok: true, invocation: this.rawEvent.invocation, completionMeta: {} };
  }

  complete(params: InvocationCompletionParams<TSource, Record<string, never>>): TaskExecutionOutcome<unknown> {
    return params.outcome;
  }
}

export interface InvokeTaskParams<TSource extends BaseTriggerSource<string, unknown>> {
  /** The context the Task runs in, as `createTaskContext` builds it. */
  readonly context: TaskContext<TSource>;
  /** The input before validation: the runtime validates it against the Task's schema. */
  readonly input: unknown;
  /**
   * The adapters of the test's own triggers. A test trigger supplies its
   * adapter here and the `rawEvent` that adapter recognizes; without one the
   * invocation is synthesized from the context's event. The two queued
   * adapters come from `createQueuedInvocationAdapters`.
   */
  readonly adapters?: AnyInvocationAdapters;
  readonly rawEvent?: unknown;
  /** The gate that decides who is calling; every invocation is admitted with no caller when omitted. */
  readonly callerGate?: ITaskCallerGate;
}

/**
 * Runs a Task through the real runtime, outside any transport: the input is
 * validated, the environment loaded, the handler run inside the context
 * given, and the trigger-independent outcome answered. An isolated registry
 * lets a test trigger — a kind the production surface does not accept — be
 * run end to end.
 */
export async function invokeTask<TOutput, TSource extends BaseTriggerSource<string, unknown>>(
  task: WaldeTask<unknown, TOutput, TSource> | RuntimeTaskInstance,
  params: InvokeTaskParams<TSource>,
): Promise<TaskExecutionOutcome<TOutput>> {
  const syntheticEvent = syntheticEventOf(params);
  const runtime = runtimeOf<TOutput, TSource>(task, params, syntheticEvent);
  return await runtime.execute(params.rawEvent ?? syntheticEvent);
}

/**
 * Runs a Task the way its Lambda does: the raw event through the runtime
 * and back through the adapter that decoded it, so the adapter's completion
 * runs too. A queued adapter's completion forwards a rejected or
 * unauthorized record to the dead-letter queue and ends with nothing; the
 * record is acknowledged only once that resolved.
 */
export async function handleTask<TSource extends BaseTriggerSource<string, unknown>>(
  task: WaldeTask<unknown, unknown, TSource> | RuntimeTaskInstance,
  params: InvokeTaskParams<TSource>,
): Promise<unknown> {
  const syntheticEvent = syntheticEventOf(params);
  const runtime = runtimeOf<unknown, TSource>(task, params, syntheticEvent);
  return await runtime.handle(params.rawEvent ?? syntheticEvent);
}

function syntheticEventOf<TSource extends BaseTriggerSource<string, unknown>>(params: InvokeTaskParams<TSource>): SyntheticInvocationEvent<TSource> {
  // The source of a queued trigger carries the input it delivers, a
  // schedule's static input or an event's payload. A test that names no
  // input of its own delivers that one, as a queue record would.
  const source = params.context.event.source as TSource & { readonly input?: unknown };
  const input = params.input === undefined && typeof source === 'object' && source !== null && 'input' in source
    ? source.input
    : params.input;
  return { invocation: { event: params.context.event, input } };
}

function runtimeOf<TOutput, TSource extends BaseTriggerSource<string, unknown>>(
  task: WaldeTask<unknown, TOutput, TSource> | RuntimeTaskInstance,
  params: InvokeTaskParams<TSource>,
  syntheticEvent: SyntheticInvocationEvent<TSource>,
): TaskRuntime<unknown, TOutput, TSource> {
  // The synthetic adapter recognizes this one event object and no other, so
  // the event the runtime is given when the test supplies none is this one.
  const synthetic = new SyntheticInvocationAdapter(syntheticEvent);
  // The adapters are typed by the sources they decode, which the runtime
  // then authorizes against the task's own: the registry is erased to the
  // task's sources here.
  const adapters = new InvocationAdapterRegistry<TSource>([
    ...((params.adapters?.all() ?? []) as unknown as readonly IInvocationAdapter<TSource, unknown, unknown>[]),
    synthetic,
  ]);
  const dependencies: TaskRuntimeDependencies<TSource> = {
    adapters,
    // The context of the invocation is the runtime's own, built from the
    // logger and the cloud surface of the context the test built and bound
    // once the input schema accepted the input, with the parsed value on the
    // source: `this.context` inside the Task reads exactly what a Lambda would.
    contextProvider: nodeTaskContextProvider,
    declaredEnvironmentProvider: nodeDeclaredEnvironmentProvider,
    callerGate: params.callerGate ?? OPEN_TASK_CALLER_GATE,
    loggerFactory: () => params.context.logger,
    cloudFactory: () => params.context.cloud,
  };
  return new TaskRuntime<unknown, TOutput, TSource>(task, dependencies, {
    taskName: params.context.execution.taskName,
    defaultTaskKind: params.context.execution.taskKind,
  });
}

/**
 * A dead-letter forwarder that forwards nothing and forgets nothing: a test
 * reads back what the runtime asked to move to a dead-letter queue, with the
 * attributes the real forwarder would have written.
 */
export class RecordingDeadLetterForwarder implements IDeadLetterForwarder {
  readonly forwards: DeadLetterForward[] = [];

  async forward(letter: DeadLetterForward): Promise<void> {
    this.forwards.push(Object.freeze({ ...letter }));
  }
}

/** What `simulateSchedule` needs: the tick's trigger, and optionally its instant and its static input. */
export interface SimulateScheduleParams<TInput = undefined> {
  /** The id of the schedule trigger that produced the tick. */
  readonly triggerId: string;
  /** The tick's scheduled instant, ISO 8601; the moment of the call when omitted. */
  readonly scheduledTime?: string;
  /** The static input the schedule carries; omit it when the schedule carries none. */
  readonly input?: TInput;
  /** The name the Task is deployed under; `task` when omitted. */
  readonly taskName?: string;
}

/**
 * The parameters `invokeTask` needs for one tick of a schedule trigger: the
 * context whose event is the tick, exactly as the schedule adapter builds
 * it from a record of the Task's queue. A test spreads them and adds the
 * input the tick delivers:
 *
 * ```ts
 * const outcome = await invokeTask(new DailyLeadDigest(), {
 *   ...simulateSchedule({ triggerId: 'nightly', scheduledTime: '2026-12-16T07:00:00Z' }),
 *   input: undefined,
 * });
 * ```
 *
 * The event id is `test-schedule-<triggerId>`, the delivery the first, and
 * the schedule's name `simulated-<triggerId>`.
 */
export function simulateSchedule<TInput = undefined>(
  params: SimulateScheduleParams<TInput>,
): Pick<InvokeTaskParams<ScheduleTriggerSource<TInput>>, 'context'> {
  const scheduledTime = params.scheduledTime ?? new Date().toISOString();
  const source: ScheduleTriggerSource<TInput> = Object.freeze({
    kind: 'schedule',
    triggerId: params.triggerId,
    scheduleName: `simulated-${params.triggerId}`,
    scheduledTime,
    delivery: 1,
    input: params.input as TInput,
  });
  return {
    context: createTaskContext<ScheduleTriggerSource<TInput>>({
      taskName: params.taskName ?? 'task',
      taskKind: 'task',
      source,
      executionId: `test-schedule-${params.triggerId}`,
      occurredAt: scheduledTime,
    }),
  };
}

/** What `simulateRawRequest` needs: the method and the body, and optionally the query, the headers, the task's name and its path. */
export interface SimulateRawRequestParams {
  readonly method: 'GET' | 'POST';
  /** The body as sent: a string is encoded as UTF-8. */
  readonly body: string | Uint8Array;
  /** The query string without `?`; empty when omitted. */
  readonly query?: string;
  /** The headers in any letter case; none when omitted. */
  readonly headers?: Readonly<Record<string, string>>;
  /** The name the API is deployed under; `task` when omitted. */
  readonly taskName?: string;
  /** The `path` the API declares, such as `webhooks/stripe`; the task's name when omitted. */
  readonly path?: string;
}

/**
 * The parameters `invokeTask` needs for one request to an API that declares
 * `WaldeInput.rawRequest()`:
 *
 * ```ts
 * const outcome = await invokeTask(new StripeWebhook(), simulateRawRequest({
 *   method: 'POST',
 *   body,
 *   headers: { 'Stripe-Signature': signForTest(body) },
 * }));
 * ```
 */
export function simulateRawRequest(
  params: SimulateRawRequestParams,
): Pick<InvokeTaskParams<HttpApiTriggerSource>, 'context' | 'input'> {
  const taskName = params.taskName ?? 'task';
  const input = new WaldeRawRequest({
    method: params.method,
    path: `${CLOUD_API_URL_PREFIX}${params.path ?? taskName}`,
    query: params.query ?? '',
    headers: params.headers ?? {},
    body: typeof params.body === 'string' ? new TextEncoder().encode(params.body) : params.body,
  });
  const userAgent = input.header('user-agent');
  return {
    context: createTaskContext<HttpApiTriggerSource>({
      taskName,
      taskKind: 'api',
      source: {
        kind: 'http-api',
        method: input.method,
        path: input.path,
        requestId: 'test-request',
        sourceIp: '127.0.0.1',
        userAgent: userAgent.isSome() ? userAgent.value : '',
      },
      executionId: 'test-request',
    }),
    input,
  };
}

/** What `simulateEvent` needs: the event's name and payload, and optionally its id, its publisher, its instant and the task's name. */
export interface SimulateEventParams<TInput = unknown> {
  /** The event name, which the runtime resolves to the Task's trigger that declares it. */
  readonly name: string;
  /** The event's payload: the input the handler receives once the Task's schema accepts it. */
  readonly data: TInput;
  /** The publisher's id of the event, which is also the id of the execution; `test-event` when omitted. */
  readonly eventId?: string;
  /** What published the event, a task's name as a rule; `test` when omitted. */
  readonly publisher?: string;
  /** The publication instant, ISO 8601; the moment of the call when omitted. */
  readonly publishedAt?: string;
  /** The name the Task is deployed under; `task` when omitted. */
  readonly taskName?: string;
}

/**
 * The parameters `invokeTask` needs for one delivery of an application
 * event: the context whose event is the publication, exactly as the event
 * adapter builds it from a record of the Task's queue. The runtime resolves
 * the trigger by the event's name against the Task's own triggers, so the
 * source names none. A test spreads them and adds the input the event
 * delivers, or names none and delivers the payload:
 *
 * ```ts
 * const outcome = await invokeTask(new SyncCrm(), {
 *   ...simulateEvent({ name: 'lead.created', data: { leadId: 'l-1' }, publisher: 'submit-lead' }),
 *   input: undefined,
 * });
 * ```
 */
export function simulateEvent<TInput = unknown>(
  params: SimulateEventParams<TInput>,
): Pick<InvokeTaskParams<EventTriggerSource<TInput>>, 'context'> {
  const publishedAt = params.publishedAt ?? new Date().toISOString();
  const eventId = params.eventId ?? 'test-event';
  const source: EventTriggerSource<TInput> = Object.freeze({
    kind: 'event',
    // The runtime fills the trigger id in by the event's name.
    triggerId: '',
    name: params.name,
    eventId,
    publishedAt,
    publisher: params.publisher ?? 'test',
    delivery: 1,
    input: params.data,
  });
  return {
    context: createTaskContext<EventTriggerSource<TInput>>({
      taskName: params.taskName ?? 'task',
      taskKind: 'task',
      source,
      executionId: eventId,
      occurredAt: publishedAt,
    }),
  };
}

/** The two queued adapters over the forwarder given, in a registry a test hands `invokeTask`. */
export type QueuedInvocationAdapters = InvocationAdapterRegistry<QueuedAdapterSource, Promise<void>, QueuedCompletionMeta> & {
  readonly schedule: ScheduleInvocationAdapter;
  readonly event: EventInvocationAdapter;
};

/**
 * The schedule and event adapters over the forwarder given, so a test runs a
 * queued trigger through the real runtime and reads what it forwarded:
 *
 * ```ts
 * const adapters = createQueuedInvocationAdapters(new RecordingDeadLetterForwarder());
 * const outcome = await invokeTask(task, { context, input: undefined, adapters, rawEvent });
 * ```
 *
 * The helpers that build the `context` and the `rawEvent` of a tick or an
 * event are `simulateSchedule` and `simulateEvent`, and the fixtures of a
 * record are the test's own.
 */
export function createQueuedInvocationAdapters(forwarder: IDeadLetterForwarder): QueuedInvocationAdapters {
  const schedule = new ScheduleInvocationAdapter(forwarder);
  const event = new EventInvocationAdapter(forwarder);
  const adapters: readonly QueuedInvocationAdapter[] = [schedule, event];
  const registry = new InvocationAdapterRegistry<QueuedAdapterSource, Promise<void>, QueuedCompletionMeta>(adapters);
  return Object.assign(registry, { schedule, event });
}
