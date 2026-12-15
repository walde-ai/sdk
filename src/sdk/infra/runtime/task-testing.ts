import type { WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';
import type { ITaskLogger, TaskContext, TaskKind } from '@/sdk/domain/entities/task-context';
import type { BaseTriggerSource, TaskInvocation, TaskInvocationEvent } from '@/sdk/domain/entities/task-invocation';
import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';
import { InvocationAdapterRegistry } from '@/sdk/domain/entities/invocation-adapter-registry';
import type { IInvocationAdapter, InvocationCompletionParams, InvocationDecodeResult } from '@/sdk/domain/ports/in/invocation-adapter';
import type { ITaskContextProvider } from '@/sdk/domain/ports/out/task-context-provider';
import { OPEN_TASK_CALLER_GATE, type ITaskCallerGate } from '@/sdk/domain/ports/out/task-caller-gate';
import type { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';
import type { WaldeTask } from '@/sdk/domain/entities/task';
import { TaskRuntime } from './task-runtime';
import type { RuntimeTaskInstance, TaskRuntimeDependencies } from './task-runtime';
import type { TaskLoggerSeverity } from './json-task-logger';
import { WaldeCloudRelay } from '@/sdk/infra/futures/walde-cloud-future';
import { getActiveConfigurationSource } from '@/sdk/domain/ports/out/configuration-source';
import { getActiveTaskContextProvider } from '@/sdk/domain/ports/out/task-context-provider';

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

export interface CreateTaskContextParams<TSource extends BaseTriggerSource<string>> {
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
}

/** A context whose logger can be read back in a test. */
export type RecordingTaskContext<TSource extends BaseTriggerSource<string>> = TaskContext<TSource> & {
  readonly logger: RecordingTaskLogger;
};

/**
 * Builds the context of one invocation by hand, for a handler called
 * directly: a recording logger, the trigger source given, and a cloud
 * surface over the publisher given — fakes, in a
 * test. Nothing is read from the process or from AWS.
 */
export function createTaskContext<TSource extends BaseTriggerSource<string>>(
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

  const context: RecordingTaskContext<TSource> = {
    execution: Object.freeze({ id: executionId, taskName: params.taskName, taskKind: params.taskKind }),
    event,
    logger,
    cloud: new WaldeCloudRelay(
      () => ({ publisher, tenantId }),
      () => getActiveConfigurationSource(),
    ),
  };
  return Object.freeze(context);
}

/** The raw event `invokeTask` hands the runtime when a test supplies none. */
interface SyntheticInvocationEvent<TSource extends BaseTriggerSource<string>> {
  readonly invocation: TaskInvocation<unknown, TSource>;
}

/** The adapter of a direct invocation: it recognizes its own event and completes with the outcome itself. */
class SyntheticInvocationAdapter<TSource extends BaseTriggerSource<string>>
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

/**
 * Runs a direct invocation through the active context provider (Node's
 * asynchronous local storage), substituting the context the test built, so
 * `this.context` inside the Task reads the test's context and nothing leaks
 * after the call.
 */
class FixedTaskContextProvider<TSource extends BaseTriggerSource<string>> implements ITaskContextProvider {
  constructor(private readonly context: TaskContext<TSource>) {}

  current() {
    return getActiveTaskContextProvider().current();
  }

  async run<TContext extends TaskContext<BaseTriggerSource<string>>, T>(
    _context: TContext,
    work: () => Promise<T>,
  ): Promise<T> {
    return await getActiveTaskContextProvider().run(this.context as unknown as TaskContext<BaseTriggerSource<string>>, work);
  }
}

export interface InvokeTaskParams<TSource extends BaseTriggerSource<string>> {
  /** The context the Task runs in, as `createTaskContext` builds it. */
  readonly context: TaskContext<TSource>;
  /** The input before validation: the runtime validates it against the Task's schema. */
  readonly input: unknown;
  /**
   * The adapters of the test's own triggers. A test trigger supplies its
   * adapter here and the `rawEvent` that adapter recognizes; without one the
   * invocation is synthesized from the context's event.
   */
  readonly adapters?: InvocationAdapterRegistry<TSource>;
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
export async function invokeTask<TOutput, TSource extends BaseTriggerSource<string>>(
  task: WaldeTask<unknown, TOutput, TSource> | RuntimeTaskInstance,
  params: InvokeTaskParams<TSource>,
): Promise<TaskExecutionOutcome<TOutput>> {
  const syntheticEvent: SyntheticInvocationEvent<TSource> = {
    invocation: { event: params.context.event, input: params.input },
  };
  const synthetic = new SyntheticInvocationAdapter(syntheticEvent);
  const adapters = new InvocationAdapterRegistry<TSource>([...(params.adapters?.all() ?? []), synthetic]);
  const dependencies: TaskRuntimeDependencies<TSource> = {
    adapters,
    contextProvider: new FixedTaskContextProvider(params.context),
    callerGate: params.callerGate ?? OPEN_TASK_CALLER_GATE,
    loggerFactory: () => params.context.logger,
    cloudFactory: () => params.context.cloud,
  };
  const runtime = new TaskRuntime<unknown, TOutput, TSource>(task, dependencies, {
    taskName: params.context.execution.taskName,
    defaultTaskKind: params.context.execution.taskKind,
  });
  return await runtime.execute(params.rawEvent ?? syntheticEvent);
}
