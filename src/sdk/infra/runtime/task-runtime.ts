import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { BaseTriggerSource, TaskInvocationEvent, WorkflowStepTriggerSource } from '@/sdk/domain/entities/task-invocation';
import type { StepTimeout } from '@/sdk/domain/entities/step-timeout';
import { bindOwnCase } from '@/sdk/domain/entities/case/own-case';
import { bindCompletionToken, type CompletionTokenGrant } from '@/sdk/domain/entities/workflow/completion-token';
import type { ConnectorToolFailureReason, TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';
import { isNoInputSchema } from '@/sdk/domain/entities/task-input';
import type { WaldeInputSchema, WaldeInputSchemaResult } from '@/sdk/domain/entities/task-input';
import { outputSchemaOf, refusedOutputMessage } from '@/sdk/domain/entities/task-output';
import { errorLogFields, thrownText, toError } from '@/sdk/domain/entities/thrown-error';
import type { ITaskCloud, ITaskLogger, TaskContext, TaskKind, TaskSite } from '@/sdk/domain/entities/task-context';
import type { WaldeTask } from '@/sdk/domain/entities/task';
import { WaldeTrigger } from '@/sdk/domain/entities/task-trigger';
import type { InvocationAdapterRegistry } from '@/sdk/domain/entities/invocation-adapter-registry';
import type { HandlerRun, IInvocationAdapter } from '@/sdk/domain/ports/in/invocation-adapter';
import type { TaskHostContext } from '@/sdk/domain/ports/in/task-host-context';
import type { ITaskContextProvider } from '@/sdk/domain/ports/out/task-context-provider';
import {
  getActiveDeclaredEnvironmentProvider,
  type IDeclaredEnvironmentProvider,
} from '@/sdk/domain/ports/out/declared-environment-provider';
import type { ITaskCallerGate, TaskCallerAdmission } from '@/sdk/domain/ports/out/task-caller-gate';
import { WaldeForbiddenError } from '@/sdk/domain/errors/walde-forbidden-error';
import { formatInputIssues } from '@/sdk/infra/lambda/format-input-issues';

import type { TaskCaseFactory, TaskCaseRun } from './case/task-case-run';
import type { TaskLoggerBinding } from './json-task-logger';
import { createRunSignal, hostStopsAt, type RunSignal } from './run-signal';
import { runWithStepTimeout } from './run-with-step-timeout';

/** The trigger no task declares: a workflow names the task of each step. */
const WORKFLOW_STEP_TRIGGER_KIND = 'workflow-step';

/**
 * A Task instance as the runtime accepts it: the base class, or a
 * duck-typed object the deploy path bundled without type-checking it. The
 * deploy path reads user code after esbuild stripped its types, so a class
 * that never extended `WaldeTask` still reaches the runtime.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RuntimeTaskInstance = WaldeTask<any, any, any> | { handler(input: any): Promise<any> };

/** Whether the parsed input may reach the handler. */
export type CheckedInput =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'changed-value'; readonly message: string };

/** What a result becomes: the output the outcome carries, or why it is withheld. */
export type CheckedOutput =
  | { readonly ok: true; readonly output: unknown }
  | { readonly ok: false; readonly reason: Exclude<ConnectorToolFailureReason, 'handler-threw'>; readonly message: string };

/** The message of a handler's error that may be answered and logged. A withheld one is logged without its details. */
export interface InspectedError {
  readonly withheld: boolean;
  readonly message: string;
}

/**
 * What a task of the kind `connector-tool` adds around its handler. Its
 * result leaves the tenant's account, so the runtime asks the task before it
 * answers anything the handler returned or threw.
 */
export interface ICheckedTask {
  checkInput(params: { readonly received: unknown; readonly parsed: unknown; readonly event: TaskInvocationEvent<never> }): CheckedInput;
  checkOutput(output: unknown, logger: ITaskLogger): CheckedOutput;
  inspectError(error: Error, logger: ITaskLogger): InspectedError;
}

/** Builds the logger of one invocation; the runtime binds one per execution. */
export type TaskLoggerFactory = (binding: TaskLoggerBinding) => ITaskLogger;

/** Builds the outbound cloud surface of one invocation. */
export type TaskCloudFactory = () => ITaskCloud;

/** Reads the stage of one invocation. */
export type TaskSiteFactory = () => TaskSite;

/**
 * What the runtime depends on: the adapters of the transports it routes to,
 * the provider that binds the context, the gate that decides who is
 * calling, and the factories of the logger, the cloud surface, the stage and
 * the case.
 * Nothing in it names a transport.
 */
export interface TaskRuntimeDependencies<TSource extends BaseTriggerSource<string, unknown>> {
  readonly adapters: InvocationAdapterRegistry<TSource>;
  readonly contextProvider: ITaskContextProvider;
  /** Binds the entries the Task declares, for the warning of an undeclared read; the active provider when omitted. */
  readonly declaredEnvironmentProvider?: IDeclaredEnvironmentProvider;
  readonly callerGate: ITaskCallerGate;
  readonly loggerFactory: TaskLoggerFactory;
  readonly cloudFactory: TaskCloudFactory;
  readonly siteFactory: TaskSiteFactory;
  readonly caseFactory: TaskCaseFactory;
}

export interface TaskRuntimeOptions {
  /** The name the Task is deployed and logged under: its file's name. */
  readonly taskName: string;
  /** The kind read for an instance that declares none, as a duck-typed class does not. */
  readonly defaultTaskKind: TaskKind;
}

/**
 * The adapter, the event and the completion metadata of the invocation in
 * progress, kept in the local scope of that invocation alone — never on the
 * runtime or on the adapter — so overlapping invocations stay isolated.
 */
interface MatchedInvocation<TSource extends BaseTriggerSource<string, unknown>> {
  adapter: IInvocationAdapter<TSource>;
  event: TaskInvocationEvent<TSource>;
  /** The event's id, unless the adapter names another. */
  executionId: string;
  completionMeta: unknown;
  /** The logger of the invocation, which an adapter logs its completion beside. */
  logger: ITaskLogger;
  /** What ran the invocation; absent when the caller gave none. */
  readonly host: TaskHostContext | undefined;
  /** The timeout of the step; absent without one and under every other trigger. */
  readonly stepTimeout: StepTimeout | undefined;
  /** Set once the handler has ended. */
  handlerRun?: HandlerRun;
}

/** The members of a task instance the runtime reads, none of which it trusts. */
interface TaskMembers {
  readonly taskKind?: unknown;
  readonly triggers?: unknown;
  readonly inputSchema?: unknown;
  readonly loadEnvironment?: unknown;
  readonly environment?: unknown;
  readonly handler: (input: unknown) => Promise<unknown>;
}

function membersOf(task: RuntimeTaskInstance): TaskMembers {
  return task as unknown as TaskMembers;
}

function labelOf(kind: TaskKind, name: string): string {
  if (kind === 'api') {
    return `Cloud API handler ${name}`;
  }
  if (kind === 'task') {
    return `Task ${name}`;
  }
  if (kind === 'connector-tool') {
    return `Connector tool ${name}`;
  }
  if (kind === 'callback') {
    return `Callback step ${name}`;
  }
  if (kind === 'human') {
    return `Human step ${name}`;
  }
  throw new Error(`Unknown task kind: ${String(kind)}`);
}

/** When the attempt of a step times out, in epoch milliseconds; null for a cause without a deadline. */
function deadlineOf(event: TaskInvocationEvent<BaseTriggerSource<string, unknown>>): number | null {
  const source = event.source as BaseTriggerSource<string, unknown> & { readonly deadline?: unknown };
  return source.kind === WORKFLOW_STEP_TRIGGER_KIND && typeof source.deadline === 'string' ? Date.parse(source.deadline) : null;
}

function isStep(matched: { readonly adapter: { readonly triggerKind: string } }): boolean {
  return matched.adapter.triggerKind === WORKFLOW_STEP_TRIGGER_KIND;
}

/** A handler's `WaldeForbiddenError`, recognized by name too, as a bundle may carry its own copy of the class. */
function isWaldeForbiddenError(error: unknown): error is Error {
  if (error instanceof WaldeForbiddenError) {
    return true;
  }
  return error instanceof Error && error.name === 'WaldeForbiddenError';
}

function isTaskKind(value: unknown): value is TaskKind {
  return value === 'api' || value === 'task' || value === 'connector-tool' || waitsForAnswer(value);
}

/** Whether a task of the kind asks for something and leaves its output to whoever answers. */
function waitsForAnswer(kind: unknown): kind is 'callback' | 'human' {
  return kind === 'callback' || kind === 'human';
}

/**
 * The trigger-independent engine of every execution. For each raw event it
 * finds the adapter of the transport that carried it, decodes the event into
 * a normalized invocation, checks that the Task declares that trigger,
 * validates the input against the schema, loads the declared environment,
 * and runs the handler inside its context. It answers a
 * `TaskExecutionOutcome`; how an outcome reaches a caller — an HTTP status,
 * a rethrown error — is the adapter's `complete`.
 *
 * The runtime knows no HTTP and no retry policy. One instance serves every
 * invocation of one Task, concurrently: everything that belongs to one
 * invocation stays in the local scope of that invocation.
 */
export class TaskRuntime<
  TInput = unknown,
  TOutput = unknown,
  TSource extends BaseTriggerSource<string, TInput> = BaseTriggerSource<string, TInput>,
> {
  private readonly task: RuntimeTaskInstance;
  private readonly deps: TaskRuntimeDependencies<TSource>;
  private readonly options: TaskRuntimeOptions;

  constructor(
    task: WaldeTask<TInput, TOutput, TSource> | RuntimeTaskInstance,
    deps: TaskRuntimeDependencies<TSource>,
    options: TaskRuntimeOptions,
  ) {
    this.task = task;
    this.deps = deps;
    this.options = options;
  }

  /**
   * Runs one raw event and answers its outcome. `invokeTask` exposes it to
   * tests; a transport goes through `handle`.
   */
  async execute(rawEvent: unknown, host?: TaskHostContext): Promise<TaskExecutionOutcome<TOutput>> {
    const { outcome } = await this.executeWithAdapter(rawEvent, host);
    return outcome as TaskExecutionOutcome<TOutput>;
  }

  /**
   * Runs one raw event and hands the outcome to the adapter that decoded the
   * event. An event no adapter recognizes is a configuration error of the
   * deployment, so it is thrown rather than completed.
   */
  async handle(rawEvent: unknown, host?: TaskHostContext): Promise<unknown> {
    const { outcome, matched } = await this.executeWithAdapter(rawEvent, host);
    if (matched === null) {
      if (outcome.kind === 'misconfigured') {
        throw outcome.error;
      }
      throw new Error('An invocation no adapter matched answered an outcome that is not a misconfiguration');
    }
    return await matched.adapter.complete({
      outcome,
      event: matched.event,
      completionMeta: matched.completionMeta,
      // The execution and the logger of the invocation, so an adapter that
      // writes something of the task's own, as a dead letter, names the task
      // and logs beside the invocation's own lines.
      execution: { id: matched.executionId, taskName: this.options.taskName, taskKind: this.kindOf() },
      logger: matched.logger,
      host: matched.host,
      handlerRun: matched.handlerRun,
    });
  }

  /**
   * One lookup, then seven steps: the adapter, the decoding, the caller
   * gate, the trigger authorization with the context binding, the input
   * validation, the environment, the handler. The output of a step is then
   * checked against the task's `outputSchema`.
   */
  private async executeWithAdapter(
    rawEvent: unknown,
    host: TaskHostContext | undefined,
  ): Promise<{ outcome: TaskExecutionOutcome<TOutput>; matched: MatchedInvocation<TSource> | null }> {
    // 1. The adapter of the transport that carried the event.
    const adapter = this.deps.adapters.find(rawEvent);
    if (adapter === undefined) {
      const error = new WaldeConfigurationError(
        `${this.label()} received an invocation that no trigger adapter recognizes. The event matches none of the transports this build serves.`,
        { task: this.options.taskName },
      );
      this.loggerWithoutExecution().warn('Task misconfigured', {
        reason: 'unmatched-invocation',
        errorMessage: error.message,
      });
      return {
        outcome: { kind: 'misconfigured', reason: 'unmatched-invocation', message: error.message, error },
        matched: null,
      };
    }

    // 2. Decoding, and the capture of the event and the completion metadata
    // before any later step can fail.
    const decoded = await adapter.decode(rawEvent, host);
    const decodedEvent = decoded.ok ? decoded.invocation.event : decoded.event;
    const kind = this.kindOf();
    const matched: MatchedInvocation<TSource> = {
      adapter,
      event: decodedEvent,
      executionId: decoded.executionId === undefined ? decodedEvent.id : decoded.executionId,
      completionMeta: decoded.completionMeta,
      logger: undefined as unknown as ITaskLogger,
      host,
      // The timeout of such a step limits the wait, and the runtime of its task limits what asks.
      stepTimeout: decoded.ok && !waitsForAnswer(kind) ? decoded.stepTimeout : undefined,
    };
    const logger = this.deps.loggerFactory({
      execution: { id: matched.executionId, taskName: this.options.taskName, taskKind: kind },
      triggerKind: adapter.triggerKind,
    });
    matched.logger = logger;

    // The caller comes before the input: a caller the Task refuses learns
    // nothing about its input contract.
    const admission = await this.deps.callerGate.admit({
      rawEvent,
      triggerKind: adapter.triggerKind,
      task: this.task,
      taskName: this.options.taskName,
    });
    if (admission.kind === 'refused') {
      logger.warn('Task caller refused', { reason: admission.outcome.kind, ...admission.logFields });
      return { outcome: admission.outcome, matched };
    }

    if (decoded.taskName !== undefined && decoded.taskName !== this.options.taskName) {
      const message = `${this.label()} received an invocation for the task "${decoded.taskName}".`;
      const error = new WaldeConfigurationError(message, { task: this.options.taskName, triggerKind: adapter.triggerKind });
      logger.warn('Task misconfigured', { errorId: matched.event.id, reason: 'unknown-route', errorMessage: message });
      return { outcome: { kind: 'misconfigured', reason: 'unknown-route', message, error }, matched };
    }
    const deadline = deadlineOf(matched.event);
    if (deadline !== null && Date.now() >= deadline) {
      const message = 'The task could not be started: its deadline had passed.';
      logger.warn('Task invocation rejected', { reason: 'not-started', errorMessage: message });
      return { outcome: { kind: 'rejected', reason: 'not-started', message, issues: [] }, matched };
    }

    if (!decoded.ok) {
      logger.warn('Task invocation rejected', { reason: decoded.rejection.reason, ...admission.logFields });
      return {
        outcome: {
          kind: 'rejected',
          reason: decoded.rejection.reason,
          message: decoded.rejection.message,
          issues: decoded.rejection.issues ?? [],
        },
        matched,
      };
    }

    // 3. The Task must declare the trigger that caused the invocation: by
    // kind, by id for a tick, and by event name for an event.
    const authorization = this.authorizeTrigger(adapter.triggerKind, matched.event, decoded.completionToken);
    if (!authorization.ok) {
      const error = new WaldeConfigurationError(authorization.message, {
        task: this.options.taskName,
        triggerKind: adapter.triggerKind,
        ...authorization.detail,
      });
      logger.warn('Task misconfigured', {
        errorId: matched.event.id,
        reason: 'unauthorized-trigger',
        triggerKind: adapter.triggerKind,
        ...authorization.detail,
        errorMessage: error.message,
      });
      return {
        outcome: { kind: 'misconfigured', reason: 'unauthorized-trigger', message: error.message, error },
        matched,
      };
    }
    const event = authorization.event;
    // Every later path, the completion of a rejection included, sees the
    // authorized event, with the trigger id an event resolved to.
    matched.event = event;
    const source = event.source as TSource & { readonly triggerId?: string };
    const triggerId = typeof source.triggerId === 'string' && source.triggerId !== '' ? source.triggerId : undefined;

    const context: Omit<TaskContext<TSource>, 'signal' | 'case'> = {
      execution: { id: matched.executionId, taskName: this.options.taskName, taskKind: kind },
      event,
      logger,
      cloud: this.deps.cloudFactory(),
      site: this.deps.siteFactory(),
    };
    logger.info('Task invoked', { triggerSource: event.source, ...(triggerId !== undefined ? { triggerId } : {}) });

    // 4 to 6: the input schema, then the environment and the handler inside
    // the bound context, so `this.context` answers from the first line of
    // user code on. The context is bound once the schema accepted the input,
    // with the parsed value on `event.source.input`, so a handler that
    // narrows the source narrows its typed input with it.
    // A schema can change its input in place, so a task with checks compares with a copy.
    const received: unknown = this.checks() === undefined ? undefined : structuredClone(decoded.invocation.input);
    const parsed = this.parseInput(matched, this.inputFor(adapter.triggerKind, decoded.invocation.input));
    if (parsed.ok === false) {
      return { outcome: parsed.outcome, matched };
    }
    const checked = this.checks()?.checkInput({
      received,
      parsed: parsed.data,
      event: matched.event as unknown as TaskInvocationEvent<never>,
    });
    if (checked?.ok === false) {
      const { reason, message } = checked;
      logger.warn('Task invocation rejected', { reason, errorMessage: message });
      return { outcome: { kind: 'rejected', reason, message, issues: [] }, matched };
    }
    const run = createRunSignal({ deadline, host });
    // The case belongs to this invocation alone, because a process can run several at a time.
    const caseRun = this.deps.caseFactory({
      logger,
      signal: run.signal,
      step: isStep(matched) ? { files: decoded.caseFiles ?? null } : null,
    });
    const boundContext = this.contextWithParsedInput({ ...context, case: caseRun.taskCase, signal: run.signal }, parsed.data);
    if (decoded.completionToken !== undefined) {
      bindCompletionToken(boundContext, decoded.completionToken);
    }
    if (isStep(matched)) {
      bindOwnCase(boundContext, (matched.event.source as unknown as WorkflowStepTriggerSource).caseId);
    }

    const declaredEnvironment = this.deps.declaredEnvironmentProvider ?? getActiveDeclaredEnvironmentProvider();
    try {
      const outcome = (await this.deps.contextProvider.run(boundContext, async () =>
        await declaredEnvironment.run({ declaredNames: this.declaredEnvironmentNames(), logger }, async () =>
          await this.executeBound({ matched, admission, parsedInput: parsed.data, run, caseRun })),
      )) as TaskExecutionOutcome<TOutput>;
      return { outcome, matched };
    } finally {
      run.clear();
    }
  }

  /**
   * The input the schema reads. A step always has one, `{}` when it reads no
   * field of the state, while `WaldeInput.none()` accepts `undefined` alone.
   */
  private inputFor(triggerKind: string, rawInput: unknown): unknown {
    const isEmpty = typeof rawInput === 'object' && rawInput !== null && Object.keys(rawInput).length === 0;
    return triggerKind === WORKFLOW_STEP_TRIGGER_KIND && isEmpty && isNoInputSchema(membersOf(this.task).inputSchema) ? undefined : rawInput;
  }

  /**
   * Step 4, the input schema, read unconditionally: the deploy path never
   * type-checks user code, so the runtime is the last line of defence. A
   * schema that throws is a failure of the run, and a rejection for a step and
   * for a connector's tool, whose callers must know that the handler never
   * ran. A schema that refuses the input is a rejection, with its issues.
   */
  private parseInput(
    matched: MatchedInvocation<TSource>,
    rawInput: unknown,
  ): { readonly ok: true; readonly data: unknown } | { readonly ok: false; readonly outcome: TaskExecutionOutcome<TOutput> } {
    const { logger, event: { id: errorId } } = matched;
    const inputSchema = membersOf(this.task).inputSchema as { safeParse?: unknown } | undefined | null;
    if (inputSchema === undefined || inputSchema === null || typeof inputSchema !== 'object'
      || typeof inputSchema.safeParse !== 'function') {
      const message = `${this.label()} is misconfigured: an input schema is required.`;
      const error = new WaldeConfigurationError(message, { task: this.options.taskName });
      logger.warn('Task misconfigured', { errorId, reason: 'missing-input-schema', errorMessage: message });
      return { ok: false, outcome: { kind: 'misconfigured', reason: 'missing-input-schema', message, error } };
    }

    let parsed: WaldeInputSchemaResult<TInput>;
    try {
      parsed = (inputSchema as WaldeInputSchema<TInput>).safeParse(rawInput);
    } catch (error) {
      const checks = this.checks();
      if (checks === undefined) {
        const failure = this.failed(logger, errorId, error, 0);
        return { ok: false, outcome: isStep(matched) ? this.schemaThrew() : failure };
      }
      const message = `The input schema of ${this.label()} threw: ${checks.inspectError(toError(error), logger).message}`;
      logger.warn('Task invocation rejected', { reason: 'invalid-input', errorMessage: message });
      return { ok: false, outcome: { kind: 'rejected', reason: 'invalid-input', message, issues: [] } };
    }
    if (parsed.success !== true) {
      const issues = parsed.error?.issues ?? [];
      const message = formatInputIssues(issues);
      logger.warn('Task invocation rejected', { reason: 'invalid-input', issueCount: issues.length });
      return { ok: false, outcome: { kind: 'rejected', reason: 'invalid-input', message, issues } };
    }
    return { ok: true, data: parsed.data };
  }

  /**
   * The context of the invocation with the parsed input on the source: a
   * source that carries an input (a schedule's static input, an event's
   * payload) shows the value the schema accepted, the same value the handler
   * receives as its argument. A source that carries none, as the HTTP one,
   * is left as it is.
   */
  private contextWithParsedInput(context: TaskContext<TSource>, parsedInput: unknown): TaskContext<TSource> {
    const source = context.event.source as TSource & Record<PropertyKey, unknown>;
    if (typeof source !== 'object' || source === null || !('input' in source)) {
      return context;
    }
    return {
      ...context,
      event: Object.freeze({ ...context.event, source: Object.freeze({ ...source, input: parsedInput }) }) as TaskInvocationEvent<TSource>,
    } as TaskContext<TSource>;
  }

  /**
   * Whether the Task declares the trigger that caused an invocation. A
   * source that carries a trigger id, as a schedule tick does with its
   * message group, must match a declared trigger of the kind by that id. An
   * event is resolved by its name: the declared event trigger whose
   * definition names the event is the one that produced the delivery, and
   * its id becomes the source's `triggerId`. A source that carries neither,
   * as the HTTP one, is authorized by its kind alone. A step is never
   * declared: a workflow names the task, which needs an `outputSchema`. A
   * callback step and a human step run in no other way, and the first needs
   * its token. The runtime needs no registry for this: it classifies by what
   * the Task declares now, so a record of a trigger the Task no longer
   * declares never runs.
   */
  private authorizeTrigger(
    triggerKind: string,
    event: TaskInvocationEvent<TSource>,
    completionToken: CompletionTokenGrant | undefined,
  ): { readonly ok: true; readonly event: TaskInvocationEvent<TSource> } | { readonly ok: false; readonly message: string; readonly detail: Record<string, string> } {
    const declaredOfKind = this.declaredTriggers().filter((trigger) => (trigger as { kind?: unknown }).kind === triggerKind);
    const source = event.source as TSource & { readonly triggerId?: unknown; readonly name?: unknown };
    const refuse = (message: string, detail: Record<string, string>): { readonly ok: false; readonly message: string; readonly detail: Record<string, string> } => ({ ok: false, message, detail });

    const kind = this.kindOf();
    if (waitsForAnswer(kind) && triggerKind !== WORKFLOW_STEP_TRIGGER_KIND) {
      return refuse(`${this.label()} runs only as a step of a workflow.`, { triggerKind });
    }
    if (kind === 'callback' && completionToken === undefined) {
      return refuse(`${this.label()} cannot run, because its message has no completion token.`, { triggerKind });
    }

    if (triggerKind === WORKFLOW_STEP_TRIGGER_KIND) {
      return outputSchemaOf(this.task) === null
        ? refuse(`${this.label()} cannot run as a step of a workflow, because it declares no \`outputSchema\`.`, { triggerKind })
        : { ok: true, event };
    }

    if (declaredOfKind.length === 0) {
      return refuse(
        `${this.label()} does not declare the trigger "${triggerKind}" that invoked it. Add it to the task's \`triggers\`.`,
        { triggerKind },
      );
    }

    const triggerId = source.triggerId;
    if (typeof triggerId === 'string' && triggerId !== '') {
      const declared = declaredOfKind.find((trigger) => (trigger as { id?: unknown }).id === triggerId);
      if (declared === undefined) {
        return refuse(
          `${this.label()} does not declare the trigger "${triggerKind}" with the id "${triggerId}" that invoked it; the trigger was removed from the task's \`triggers\`, so its message is never run.`,
          { triggerKind, triggerId },
        );
      }
      return { ok: true, event };
    }

    const eventName = source.name;
    if (typeof eventName === 'string') {
      const declared = declaredOfKind.find((trigger) => (trigger as { event?: { name?: unknown } }).event?.name === eventName);
      if (declared === undefined) {
        return refuse(
          `${this.label()} does not declare an event trigger for the event "${eventName}" that invoked it, so its message is never run.`,
          { triggerKind, eventName },
        );
      }
      const id = (declared as { id?: unknown }).id;
      return {
        ok: true,
        event: Object.freeze({ ...event, source: Object.freeze({ ...source, triggerId: typeof id === 'string' ? id : '' }) }) as TaskInvocationEvent<TSource>,
      };
    }

    return { ok: true, event };
  }

  /** The declared environment, loaded and validated before user code, then the handler inside the caller's scope. */
  private async executeBound(input: {
    readonly matched: MatchedInvocation<TSource>;
    readonly admission: Extract<TaskCallerAdmission, { kind: 'admitted' }>;
    readonly parsedInput: unknown;
    readonly run: RunSignal;
    readonly caseRun: TaskCaseRun;
  }): Promise<TaskExecutionOutcome<TOutput>> {
    const { matched, admission, parsedInput, run, caseRun } = input;
    const { logger, event: { id: errorId } } = matched;
    // 5. The declared environment, loaded and validated before user code.
    const loadEnvironment = membersOf(this.task).loadEnvironment;
    if (typeof loadEnvironment === 'function') {
      try {
        await (loadEnvironment as () => Promise<void>).call(this.task);
      } catch (error) {
        if (error instanceof WaldeConfigurationError) {
          const message = thrownText(error);
          logger.warn('Task misconfigured', { errorId, reason: 'invalid-environment', errorMessage: message });
          return { kind: 'misconfigured', reason: 'invalid-environment', message, error };
        }
        const checks = this.checks();
        if (checks === undefined) {
          const failure = this.failed(logger, errorId, error, 0);
          return isStep(matched) ? this.environmentNotLoaded(failure.message) : failure;
        }
        // `failed` tells the caller of a connector's tool that its handler ran.
        const message = `The environment of ${this.label()} could not be read: ${checks.inspectError(toError(error), logger).message}`;
        logger.error('Task misconfigured', { errorId, reason: 'invalid-environment', errorMessage: message });
        return { kind: 'misconfigured', reason: 'invalid-environment', message, error: new WaldeConfigurationError(message, { task: this.options.taskName }) };
      }
    }

    // 6. The handler, inside the caller's scope, so `this.user()` answers
    // the verified caller. Store and user pool access is checked by the
    // client `this.cloud()` builds from the Task's own `permissions`.
    const checks = this.checks();
    const startedAt = Date.now();
    try {
      let output: TOutput;
      try {
        output = (await this.withinStepTimeout(matched, async () => await admission.run(async () => {
          run.start();
          return await membersOf(this.task).handler(parsedInput as TInput);
        }))) as TOutput;
      } finally {
        // A handler that was left behind goes on, so the case closes here and not when the handler ends.
        matched.handlerRun = {
          startedAt: new Date(startedAt).toISOString(),
          endedAt: new Date().toISOString(),
          timedOut: run.hasTimedOut(),
          casePosts: caseRun.close(),
        };
      }
      const durationMs = Date.now() - startedAt;
      if (isStep(matched)) {
        const checked = this.checkStepOutput(output);
        if (!checked.ok) {
          return this.refusedResult(logger, errorId, 'invalid-output', checked.message, durationMs);
        }
        logger.info('Task succeeded', { durationMs, ...admission.logFields });
        return { kind: 'succeeded', output: checked.output as TOutput, durationMs };
      }
      if (checks !== undefined) {
        const checked = checks.checkOutput(output, logger);
        if (!checked.ok) {
          return this.refusedResult(logger, errorId, checked.reason, checked.message, durationMs);
        }
        logger.info('Task succeeded', { durationMs, ...admission.logFields });
        return { kind: 'succeeded', output: checked.output as TOutput, durationMs };
      }
      logger.info('Task succeeded', { durationMs, ...admission.logFields });
      return { kind: 'succeeded', output, durationMs };
    } catch (error) {
      if (checks !== undefined) {
        const durationMs = Date.now() - startedAt;
        const failure = toError(error);
        const inspected = checks.inspectError(failure, logger);
        return inspected.withheld
          ? this.refusedResult(logger, errorId, 'handler-threw', inspected.message, durationMs)
          : { ...this.failed(logger, errorId, failure, durationMs), reason: 'handler-threw' };
      }
      if (isWaldeForbiddenError(error)) {
        logger.warn('Task caller refused', { reason: 'forbidden', authOutcome: 'forbidden:handler', ...admission.logFields });
        return { kind: 'forbidden', message: `Forbidden: ${thrownText(error)}` };
      }
      return this.failed(logger, errorId, error, Date.now() - startedAt);
    }
  }

  /** Waits for the handler, and no longer than its step's timeout allows when the invocation has one. */
  private async withinStepTimeout({ stepTimeout, host, logger, event }: MatchedInvocation<TSource>, handler: () => Promise<unknown>): Promise<unknown> {
    if (stepTimeout === undefined) {
      return await handler();
    }
    const onLateError = (error: unknown): void => logger.warn('Task failed after its timeout', { errorId: event.id, ...errorLogFields(toError(error)) });
    return await runWithStepTimeout({ timeout: stepTimeout, hostStopsAt: hostStopsAt(host), handler, onLateError });
  }

  /** A step whose schema threw on its input, as a transform with `JSON.parse` does. The error can repeat the input, so the log alone has it. */
  private schemaThrew(): TaskExecutionOutcome<TOutput> {
    const issue = { path: [], message: 'the schema threw an error, which the log of the task has' };
    return { kind: 'rejected', reason: 'invalid-input', message: formatInputIssues([issue]), issues: [issue] };
  }

  /** A step whose handler never began, because a read of its environment failed. A wrong value is a misconfiguration instead. */
  private environmentNotLoaded(cause: string): TaskExecutionOutcome<TOutput> {
    const message = `The task could not be started: its environment could not be loaded, because ${cause}.`;
    return { kind: 'rejected', reason: 'not-started', message, issues: [] };
  }

  /**
   * What a step's handler returned, as its schema parses it. A handler that
   * returned nothing gives `{}`. So does a callback step, whose schema is that
   * of the answer it now waits for. A human step has such a schema too, and
   * gives its question as it is, which the platform checks.
   */
  private checkStepOutput(output: unknown): { readonly ok: true; readonly output: unknown } | { readonly ok: false; readonly message: string } {
    const kind = this.kindOf();
    if (kind === 'callback') {
      return { ok: true, output: {} };
    }
    const returned = output === undefined ? {} : output;
    if (kind === 'human') {
      return { ok: true, output: returned };
    }
    const schema = outputSchemaOf(this.task);
    if (schema === null) {
      throw new Error(`${this.label()} ran as a step without an outputSchema`);
    }
    const parsed = schema.safeParse(returned);
    return parsed.success ? { ok: true, output: parsed.data } : { ok: false, message: refusedOutputMessage(parsed.error?.issues ?? []) };
  }

  /** The checks of a connector's tool; none for every other kind, whatever members its class has. */
  private checks(): ICheckedTask | undefined {
    return this.kindOf() === 'connector-tool' ? (this.task as unknown as ICheckedTask) : undefined;
  }

  /** A failure whose details may not be written: the line and the outcome carry the message given alone. */
  private refusedResult(
    logger: ITaskLogger,
    errorId: string,
    reason: ConnectorToolFailureReason,
    message: string,
    durationMs: number,
  ): TaskExecutionOutcome<TOutput> {
    logger.error('Task failed', { errorId, reason, errorMessage: message, durationMs });
    return { kind: 'failed', reason, error: new Error(message), message, durationMs };
  }

  private failed(logger: ITaskLogger, errorId: string, error: unknown, durationMs: number): TaskExecutionOutcome<TOutput> & { kind: 'failed' } {
    const failure = toError(error);
    const fields = errorLogFields(failure);
    // The only place the failure's details are kept: a deployed Task answers
    // `Internal error` with the error id, and `errorId` finds this line alone.
    logger.error('Task failed', { errorId, ...fields, durationMs });
    return { kind: 'failed', error: failure, message: fields.errorMessage, durationMs };
  }

  /** Whether the Task's `triggers` declares the given kind. */
  private declaresTriggerKind(triggerKind: string): boolean {
    return this.declaredTriggers().some((trigger) => (trigger as { kind?: unknown }).kind === triggerKind);
  }

  /**
   * The triggers the instance declares. A class that carries no `triggers`
   * member is a duck-typed API of the legacy directory, or one wrapped
   * directly: it defaults to the HTTP trigger.
   */
  private declaredTriggers(): readonly WaldeTrigger<string>[] {
    const declared = membersOf(this.task).triggers;
    if (declared === undefined) {
      return this.kindOf() === 'api' ? Object.freeze([WaldeTrigger.httpApi()]) : Object.freeze([]);
    }
    return Array.isArray(declared) ? (declared as readonly WaldeTrigger<string>[]) : Object.freeze([]);
  }

  /** The names of the entries the Task declares; none for a class that declares no environment. */
  private declaredEnvironmentNames(): ReadonlySet<string> {
    const declared = membersOf(this.task).environment;
    return new Set(typeof declared === 'object' && declared !== null ? Object.keys(declared) : []);
  }

  /** The kind of the Task: the one its class declares, or the default for a class that declares none. */
  private kindOf(): TaskKind {
    const declared = membersOf(this.task).taskKind;
    if (isTaskKind(declared)) {
      return declared;
    }
    if (!isTaskKind(this.options.defaultTaskKind)) {
      throw new Error(`Unknown default task kind: ${String(this.options.defaultTaskKind)}`);
    }
    return this.options.defaultTaskKind;
  }

  private label(): string {
    return labelOf(this.kindOf(), this.options.taskName);
  }

  /** The logger of a line written before any execution exists, as for an event no adapter recognizes. */
  private loggerWithoutExecution(): ITaskLogger {
    return this.deps.loggerFactory({
      execution: { id: '', taskName: this.options.taskName, taskKind: this.kindOf() },
      triggerKind: '',
    });
  }
}
