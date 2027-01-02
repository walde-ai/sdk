import type { WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';
import type { ITaskLogger, TaskContext, TaskKind } from '@/sdk/domain/entities/task-context';
import { CLOUD_API_URL_PREFIX } from '@/sdk/domain/entities/cloud-api-path';
import { WaldeRawRequest } from '@/sdk/domain/entities/raw-request';
import type { BaseTriggerSource, EventTriggerSource, HttpApiTriggerSource, ScheduleTriggerSource, TaskInvocation, TaskInvocationEvent, WorkflowStepTriggerSource } from '@/sdk/domain/entities/task-invocation';
import { stepTimeoutFrom, type StepTimeout } from '@/sdk/domain/entities/step-timeout';
import type { CompletionTokenGrant } from '@/sdk/domain/entities/workflow/completion-token';
import type { WaldeHumanQuestion, WaldeHumanStep } from '@/sdk/domain/entities/workflow/walde-human-step';
import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';
import { parseWaldeDuration, type WaldeDuration } from '@/sdk/domain/entities/walde-duration';
import { WaldeValidationError } from '@/sdk/domain/errors';
import { InvocationAdapterRegistry } from '@/sdk/domain/entities/invocation-adapter-registry';
import type { IInvocationAdapter, InvocationCompletionParams, InvocationDecodeResult } from '@/sdk/domain/ports/in/invocation-adapter';
import { OPEN_TASK_CALLER_GATE, type ITaskCallerGate } from '@/sdk/domain/ports/out/task-caller-gate';
import type { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';
import type { WaldeTask } from '@/sdk/domain/entities/task';
import { some, none } from '@/std';
import type { ConnectorRun, WaldeConnector, WaldeConnectorClass, WaldeConnectorTool } from '@/sdk/domain/entities/connector';
import { connectorTaskNameOf } from '@/sdk/domain/entities/connector-naming';
import { pascalToKebab } from '@/sdk/domain/entities/resource-names';
import type { ConnectorToolFailureReason } from '@/sdk/domain/entities/task-outcome';
import type { IConfigurationSource } from '@/sdk/domain/ports/out/configuration-source';
import {
  CONNECTOR_CALL_API_VERSION,
  CONNECTOR_CALL_SOURCE,
  type ConnectorCallAnswer,
  type ConnectorCallInvocation,
  type ConnectorCallOutcome,
} from './connector-call-contract';
import { RecordingTaskCase } from './case/recording-task-case';
import type { TaskCaseFactory } from './case/task-case-run';
import { ConnectorCallInvocationAdapter } from './connector-call-invocation-adapter';
import { ConnectorToolTask } from './connector-tool-task';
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
  /** The address the context gives as `site.url`; `https://test-site.example` when omitted. */
  readonly siteUrl?: string;
}

/** The address of the stage in a test that names none. */
const TEST_SITE_URL = 'https://test-site.example';

/** A context whose logger and case can be read back in a test. */
export type RecordingTaskContext<TSource extends BaseTriggerSource<string, unknown>> = TaskContext<TSource> & {
  readonly logger: RecordingTaskLogger;
  readonly case: RecordingTaskCase;
};

/**
 * Builds the context of one invocation by hand, for a handler called
 * directly: a recording logger, a recording case, the trigger source given,
 * and a cloud surface over the publisher given — fakes, in a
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
    site: Object.freeze({ url: params.siteUrl ?? TEST_SITE_URL }),
    case: new RecordingTaskCase({ logger, isStep: params.source.kind === 'workflow-step' }),
    // `invokeTask` binds a signal of its own, as the runtime does for every invocation.
    signal: new AbortController().signal,
  };
  return Object.freeze(context);
}

/** The raw event `invokeTask` hands the runtime when a test supplies none. */
interface SyntheticInvocationEvent<TSource extends BaseTriggerSource<string, unknown>> {
  readonly invocation: TaskInvocation<unknown, TSource>;
  readonly stepTimeout: StepTimeout | undefined;
  readonly completionToken: CompletionTokenGrant | undefined;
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
    const { invocation, stepTimeout, completionToken } = this.rawEvent;
    return { ok: true, invocation, stepTimeout, completionToken, completionMeta: {} };
  }

  complete(params: InvocationCompletionParams<TSource, Record<string, never>>): TaskExecutionOutcome<unknown> {
    return params.outcome;
  }
}

/** What a simulated trigger gives `invokeTask`: a context whose log and case the test reads back. */
export interface SimulatedRun<TSource extends BaseTriggerSource<string, unknown>> {
  readonly context: RecordingTaskContext<TSource>;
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
  /** The timeout of a step, as `simulateWorkflowStep` sets it; the runtime waits for the handler as long as it takes when omitted. */
  readonly stepTimeout?: StepTimeout;
  /** The token of a callback step, as `simulateWorkflowStep` sets it. Every other task ignores it. */
  readonly completionToken?: CompletionTokenGrant;
}

/**
 * Runs a Task through the real runtime, outside any transport: the input is
 * validated, the environment loaded, the handler run inside the context
 * given, and the trigger-independent outcome answered. An isolated registry
 * lets a test trigger — a kind the production surface does not accept — be
 * run end to end. The output of a human step is its question.
 */
export async function invokeTask<TInput, TOutput>(
  task: WaldeHumanStep<TInput, TOutput>,
  params: InvokeTaskParams<WorkflowStepTriggerSource>,
): Promise<TaskExecutionOutcome<WaldeHumanQuestion>>;
export async function invokeTask<TOutput, TSource extends BaseTriggerSource<string, unknown>>(
  task: WaldeTask<unknown, TOutput, TSource> | RuntimeTaskInstance,
  params: InvokeTaskParams<TSource>,
): Promise<TaskExecutionOutcome<TOutput>>;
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
  return { invocation: { event: params.context.event, input }, stepTimeout: params.stepTimeout, completionToken: params.completionToken };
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
    siteFactory: () => params.context.site,
    caseFactory: caseFactoryOf(params.context),
  };
  return new TaskRuntime<unknown, TOutput, TSource>(task, dependencies, {
    taskName: params.context.execution.taskName,
    defaultTaskKind: params.context.execution.taskKind,
  });
}

/** The case that the test reads back. One of the test's own is used as it is, and nothing is collected from it. */
function caseFactoryOf<TSource extends BaseTriggerSource<string, unknown>>({ case: taskCase }: TaskContext<TSource>): TaskCaseFactory {
  return ({ logger }) => (taskCase instanceof RecordingTaskCase
    ? taskCase.openRun(logger)
    : { taskCase, close: () => ({ posts: [], droppedPosts: [] }) });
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
): SimulatedRun<ScheduleTriggerSource<TInput>> {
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
): SimulatedRun<HttpApiTriggerSource> & Pick<InvokeTaskParams<HttpApiTriggerSource>, 'input'> {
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
): SimulatedRun<EventTriggerSource<TInput>> {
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

/** What `simulateWorkflowStep` needs: the step and its input, and optionally the rest of what the engine says about an attempt. */
export interface SimulateWorkflowStepParams<TInput> {
  /** The key of the step in the workflow's `steps`. */
  readonly step: string;
  /** The input before validation, an object with the fields the step reads. */
  readonly input: TInput;
  /** The id of the workflow run; `test-run` when omitted. */
  readonly executionId?: string;
  /** The name of the workflow; `test-workflow` when omitted. */
  readonly workflow?: string;
  /** The version of the workflow; `1` when omitted. */
  readonly version?: string;
  /** The index in a `forEach`; 0 when omitted. */
  readonly iteration?: number;
  /** The number of the attempt; 1 when omitted. */
  readonly attempt?: number;
  /** When the attempt times out, ISO 8601; 15 minutes ahead when omitted. `this.context.signal` fires at that time. */
  readonly deadline?: string;
  /**
   * The timeout of the step, such as `'1s'`; none when omitted. The signal
   * fires at that time, and the outcome is a failure two seconds later when
   * the handler still runs.
   */
  readonly timeout?: WaldeDuration;
  /** The id of the case; `test-case` when omitted. */
  readonly caseId?: string;
  /** The number of the case; 1 when omitted. */
  readonly caseReference?: number;
  /** The name the Task is deployed under; `task` when omitted. */
  readonly taskName?: string;
}

const SIMULATED_ATTEMPT_MS = 15 * 60_000;

/** The same in every test, and no address that anything listens at. */
const SIMULATED_TOKEN = `wct_${'simulated'.padEnd(43, '0')}`;
const SIMULATED_GRANT: CompletionTokenGrant = Object.freeze({ token: SIMULATED_TOKEN, url: `https://api.example.com/v1/workflow-steps/complete/${SIMULATED_TOKEN}` });

/**
 * The parameters `invokeTask` needs to run a Task as a step, without a
 * workflow:
 *
 * ```ts
 * const outcome = await invokeTask(new NotifyKitchen(), simulateWorkflowStep({ input: order, step: 'notifyKitchen' }));
 * ```
 *
 * The Task needs an `outputSchema` and no trigger, and the outcome carries
 * the output that the schema parsed. The event id is the same for every
 * `attempt` of a step, as in a run. The time of a `timeout` begins with this
 * call.
 *
 * A callback step gets a token that is the same in every test. Its outcome has
 * the output `{}`, because the answer comes from outside, and `timeout` does
 * not stop its `send`. The outcome of a human step has the question as its
 * output, because nobody is asked in a test, and `timeout` does not stop its
 * `ask` either.
 */
export function simulateWorkflowStep<TInput>(
  params: SimulateWorkflowStepParams<TInput>,
): SimulatedRun<WorkflowStepTriggerSource> & Pick<InvokeTaskParams<WorkflowStepTriggerSource>, 'input' | 'stepTimeout' | 'completionToken'> {
  const executionId = params.executionId ?? 'test-run';
  const stepTimeout = simulatedTimeoutOf(params.timeout);
  const deadline = params.deadline ?? new Date(Date.now() + SIMULATED_ATTEMPT_MS).toISOString();
  const iteration = params.iteration ?? 0;
  return {
    context: createTaskContext<WorkflowStepTriggerSource>({
      taskName: params.taskName ?? 'task',
      taskKind: 'task',
      source: {
        kind: 'workflow-step',
        executionId,
        workflow: params.workflow ?? 'test-workflow',
        version: params.version ?? '1',
        step: params.step,
        iteration,
        attempt: params.attempt ?? 1,
        deadline: stepTimeout !== undefined && stepTimeout.endsAt < Date.parse(deadline) ? new Date(stepTimeout.endsAt).toISOString() : deadline,
        caseId: params.caseId ?? 'test-case',
        caseReference: params.caseReference ?? 1,
      },
      executionId: `${executionId}.${params.step}.1.${iteration}`,
    }),
    input: params.input,
    stepTimeout,
    completionToken: SIMULATED_GRANT,
  };
}

function simulatedTimeoutOf(timeout: WaldeDuration | undefined): StepTimeout | undefined {
  if (timeout === undefined) {
    return undefined;
  }
  const seconds = parseWaldeDuration(timeout);
  if (seconds === null || seconds === 0) {
    throw new WaldeValidationError(`The timeout ${JSON.stringify(timeout)} is not a duration; write a whole number of at least 1 followed by s, m, h or d, such as '30s'.`);
  }
  return stepTimeoutFrom({ seconds, receivedAt: Date.now() });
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

/** What `invokeConnectorTool` runs a tool with. */
export interface InvokeConnectorToolParams {
  /** The arguments before validation, as a model would write them. */
  readonly input: unknown;
  /** The text of each variable and secret, by name. Nothing is read from the process. */
  readonly environment: Readonly<Record<string, string>>;
  readonly run: ConnectorRun;
  /** Receives the lines the tool logs; without one they are dropped. */
  readonly logger?: ITaskLogger;
}

/** The outcome of one call of a tool, its result typed by `outputSchema`. */
export type ConnectorToolInvocationOutcome<TOutput> =
  | { readonly kind: 'succeeded'; readonly output: TOutput; readonly durationMs: number }
  | { readonly kind: 'failed'; readonly reason: ConnectorToolFailureReason; readonly message: string; readonly durationMs: number }
  | Extract<ConnectorCallOutcome, { kind: 'rejected' | 'misconfigured' }>;

/** What a tool of a connector answers, by the tool's key. */
export type ConnectorToolOutput<TConnector extends WaldeConnector, TKey extends keyof TConnector['tools']> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TConnector['tools'][TKey] extends WaldeConnectorTool<any, infer TOutput> ? TOutput : never;

function configurationSourceOf(environment: Readonly<Record<string, string>>): IConfigurationSource {
  const read = (name: string) => (Object.prototype.hasOwnProperty.call(environment, name) ? some(environment[name]) : none());
  return { readVariable: read, readSecret: read, loadSiteKeys: async () => undefined };
}

/**
 * Runs one tool of a connector as its Lambda does, inside the process of the
 * test: the call goes through the runtime and its checks, and comes back as
 * the platform would receive it.
 *
 * ```ts
 * const outcome = await invokeConnectorTool(Stripe, 'refundPayment', {
 *   input: { paymentId: 'pi_3Qk', amount: 40 },
 *   environment: { STRIPE_SECRET_KEY: 'sk_test_123' },
 *   run: { id: 'test-run', agent: 'refunds', profile: 'refunds-chat', callKey: 'test-key' },
 * });
 * ```
 *
 * It checks no permission, and it calls the external service when the
 * handler does.
 */
export async function invokeConnectorTool<TConnector extends WaldeConnector, TKey extends keyof TConnector['tools'] & string>(
  connectorClass: WaldeConnectorClass<TConnector>,
  toolKey: TKey,
  params: InvokeConnectorToolParams,
): Promise<ConnectorToolInvocationOutcome<ConnectorToolOutput<TConnector, TKey>>> {
  const connectorName = pascalToKebab(connectorClass.name);
  const taskName = connectorTaskNameOf(connectorName, toolKey);
  const task = new ConnectorToolTask({
    connector: new connectorClass(),
    connectorName,
    toolKey,
    definitionHash: '',
    configurationSource: configurationSourceOf(params.environment),
  });
  const { callKey, ...run } = params.run;
  const invocation: ConnectorCallInvocation = {
    source: CONNECTOR_CALL_SOURCE,
    apiVersion: CONNECTOR_CALL_API_VERSION,
    task: taskName,
    callId: 'test-call',
    callKey,
    acceptedAt: new Date().toISOString(),
    run,
    arguments: JSON.stringify(params.input) ?? 'null',
    limitedParameters: [],
  };
  const logger = params.logger ?? new RecordingTaskLogger();
  const runtime = new TaskRuntime(task, {
    adapters: new InvocationAdapterRegistry([new ConnectorCallInvocationAdapter(taskName)]) as unknown as TaskRuntimeDependencies<BaseTriggerSource<string, unknown>>['adapters'],
    contextProvider: nodeTaskContextProvider,
    declaredEnvironmentProvider: nodeDeclaredEnvironmentProvider,
    callerGate: OPEN_TASK_CALLER_GATE,
    loggerFactory: () => logger,
    cloudFactory: () => new WaldeCloudRelay(
      () => ({ publisher: new RecordingEventPublisher(), tenantId: 'test-tenant', siteId: 'test-site', source: taskName }),
      () => getActiveConfigurationSource(),
    ),
    siteFactory: () => Object.freeze({ url: TEST_SITE_URL }),
    caseFactory: () => new RecordingTaskCase({ logger, isStep: false }).openRun(logger),
  }, { taskName, defaultTaskKind: 'connector-tool' });
  const { outcome } = (await runtime.handle(invocation)) as ConnectorCallAnswer;
  return outcome.kind === 'succeeded'
    ? { ...outcome, output: JSON.parse(outcome.output) as ConnectorToolOutput<TConnector, TKey> }
    : outcome;
}
