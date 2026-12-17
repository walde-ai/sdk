import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { BaseTriggerSource, TaskInvocationEvent } from '@/sdk/domain/entities/task-invocation';
import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';
import type { WaldeInputSchema, WaldeInputSchemaResult } from '@/sdk/domain/entities/task-input';
import type { ITaskCloud, ITaskLogger, TaskContext, TaskKind } from '@/sdk/domain/entities/task-context';
import type { WaldeTask } from '@/sdk/domain/entities/task';
import { WaldeTrigger } from '@/sdk/domain/entities/task-trigger';
import type { InvocationAdapterRegistry } from '@/sdk/domain/entities/invocation-adapter-registry';
import type { IInvocationAdapter } from '@/sdk/domain/ports/in/invocation-adapter';
import type { ITaskContextProvider } from '@/sdk/domain/ports/out/task-context-provider';
import type { ITaskCallerGate, TaskCallerAdmission } from '@/sdk/domain/ports/out/task-caller-gate';
import { WaldeForbiddenError } from '@/sdk/domain/errors/walde-forbidden-error';
import { formatInputIssues } from '@/sdk/infra/lambda/format-input-issues';

import type { TaskLoggerBinding } from './json-task-logger';

/**
 * A Task instance as the runtime accepts it: the base class, or a
 * duck-typed object the deploy path bundled without type-checking it. The
 * deploy path reads user code after esbuild stripped its types, so a class
 * that never extended `WaldeTask` still reaches the runtime.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RuntimeTaskInstance = WaldeTask<any, any, any> | { handler(input: any): Promise<any> };

/** Builds the logger of one invocation; the runtime binds one per execution. */
export type TaskLoggerFactory = (binding: TaskLoggerBinding) => ITaskLogger;

/** Builds the outbound cloud surface of one invocation. */
export type TaskCloudFactory = () => ITaskCloud;

/**
 * What the runtime depends on: the adapters of the transports it routes to,
 * the provider that binds the context, the gate that decides who is
 * calling, and the factories of the logger and the cloud surface. Nothing in
 * it names a transport.
 */
export interface TaskRuntimeDependencies<TSource extends BaseTriggerSource<string>> {
  readonly adapters: InvocationAdapterRegistry<TSource>;
  readonly contextProvider: ITaskContextProvider;
  readonly callerGate: ITaskCallerGate;
  readonly loggerFactory: TaskLoggerFactory;
  readonly cloudFactory: TaskCloudFactory;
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
interface MatchedInvocation<TSource extends BaseTriggerSource<string>> {
  adapter: IInvocationAdapter<TSource>;
  event: TaskInvocationEvent<TSource>;
  completionMeta: unknown;
}

/** The members of a task instance the runtime reads, none of which it trusts. */
interface TaskMembers {
  readonly taskKind?: unknown;
  readonly triggers?: unknown;
  readonly inputSchema?: unknown;
  readonly loadEnvironment?: unknown;
  readonly handler: (input: unknown) => Promise<unknown>;
}

function membersOf(task: RuntimeTaskInstance): TaskMembers {
  return task as unknown as TaskMembers;
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function labelOf(kind: TaskKind, name: string): string {
  if (kind === 'api') {
    return `Cloud API handler ${name}`;
  }
  if (kind === 'task') {
    return `Task ${name}`;
  }
  throw new Error(`Unknown task kind: ${String(kind)}`);
}

/** A handler's `WaldeForbiddenError`, recognized by name too, as a bundle may carry its own copy of the class. */
function isWaldeForbiddenError(error: unknown): error is Error {
  if (error instanceof WaldeForbiddenError) {
    return true;
  }
  return error instanceof Error && error.name === 'WaldeForbiddenError';
}

function isTaskKind(value: unknown): value is TaskKind {
  return value === 'api' || value === 'task';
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
  TSource extends BaseTriggerSource<string> = BaseTriggerSource<string>,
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
  async execute(rawEvent: unknown): Promise<TaskExecutionOutcome<TOutput>> {
    const { outcome } = await this.executeWithAdapter(rawEvent);
    return outcome as TaskExecutionOutcome<TOutput>;
  }

  /**
   * Runs one raw event and hands the outcome to the adapter that decoded the
   * event. An event no adapter recognizes is a configuration error of the
   * deployment, so it is thrown rather than completed.
   */
  async handle(rawEvent: unknown): Promise<unknown> {
    const { outcome, matched } = await this.executeWithAdapter(rawEvent);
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
    });
  }

  /**
   * One lookup, then seven steps: the adapter, the decoding, the caller
   * gate, the trigger authorization with the context binding, the input
   * validation, the environment, the handler.
   */
  private async executeWithAdapter(
    rawEvent: unknown,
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
    const decoded = adapter.decode(rawEvent);
    const matched: MatchedInvocation<TSource> = {
      adapter,
      event: decoded.ok ? decoded.invocation.event : decoded.event,
      completionMeta: decoded.completionMeta,
    };
    const kind = this.kindOf();
    const logger = this.deps.loggerFactory({
      execution: { id: matched.event.id, taskName: this.options.taskName, taskKind: kind },
      triggerKind: adapter.triggerKind,
    });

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

    // 3. The Task must declare the trigger that caused the invocation.
    if (!this.declaresTriggerKind(adapter.triggerKind)) {
      const error = new WaldeConfigurationError(
        `${this.label()} does not declare the trigger "${adapter.triggerKind}" that invoked it. Add it to the task's \`triggers\`.`,
        { task: this.options.taskName, triggerKind: adapter.triggerKind },
      );
      logger.warn('Task misconfigured', {
        errorId: matched.event.id,
        reason: 'unauthorized-trigger',
        triggerKind: adapter.triggerKind,
        errorMessage: error.message,
      });
      return {
        outcome: { kind: 'misconfigured', reason: 'unauthorized-trigger', message: error.message, error },
        matched,
      };
    }

    const context: TaskContext<TSource> = {
      execution: { id: matched.event.id, taskName: this.options.taskName, taskKind: kind },
      event: matched.event,
      logger,
      cloud: this.deps.cloudFactory(),
    } as TaskContext<TSource>;
    logger.info('Task invoked', { triggerSource: matched.event.source });

    // 4 to 6 run inside the bound context, so `this.context` answers from
    // the first line of user code on.
    const outcome = (await this.deps.contextProvider.run(context, async () =>
      await this.executeBound(logger, matched.event.id, admission, decoded.invocation.input),
    )) as TaskExecutionOutcome<TOutput>;
    return { outcome, matched };
  }

  /** The input validation, the environment and the handler, for an invocation the Task declared. */
  private async executeBound(
    logger: ITaskLogger,
    errorId: string,
    admission: Extract<TaskCallerAdmission, { kind: 'admitted' }>,
    rawInput: unknown,
  ): Promise<TaskExecutionOutcome<TOutput>> {
    // 4. The input schema, read unconditionally: the deploy path never
    // type-checks user code, so the runtime is the last line of defence.
    const inputSchema = membersOf(this.task).inputSchema as { safeParse?: unknown } | undefined | null;
    if (inputSchema === undefined || inputSchema === null || typeof inputSchema !== 'object'
      || typeof inputSchema.safeParse !== 'function') {
      const message = `${this.label()} is misconfigured: an input schema is required.`;
      const error = new WaldeConfigurationError(message, { task: this.options.taskName });
      logger.warn('Task misconfigured', { errorId, reason: 'missing-input-schema', errorMessage: message });
      return { kind: 'misconfigured', reason: 'missing-input-schema', message, error };
    }

    let parsed: WaldeInputSchemaResult<TInput>;
    try {
      parsed = (inputSchema as WaldeInputSchema<TInput>).safeParse(rawInput);
    } catch (error) {
      return this.failed(logger, errorId, error, 0);
    }
    if (parsed.success !== true) {
      const issues = parsed.error?.issues ?? [];
      const message = formatInputIssues(issues);
      logger.warn('Task invocation rejected', { reason: 'invalid-input', issueCount: issues.length });
      return { kind: 'rejected', reason: 'invalid-input', message, issues };
    }

    // 5. The declared environment, loaded and validated before user code.
    const loadEnvironment = membersOf(this.task).loadEnvironment;
    if (typeof loadEnvironment === 'function') {
      try {
        await (loadEnvironment as () => Promise<void>).call(this.task);
      } catch (error) {
        if (error instanceof WaldeConfigurationError) {
          logger.warn('Task misconfigured', { errorId, reason: 'invalid-environment', errorMessage: error.message });
          return { kind: 'misconfigured', reason: 'invalid-environment', message: error.message, error };
        }
        return this.failed(logger, errorId, error, 0);
      }
    }

    // 6. The handler, inside the caller's scope, so `this.user()` answers
    // the verified caller. Store and user pool access is checked by the
    // client `this.cloud()` builds from the Task's own `permissions`.
    const startedAt = Date.now();
    try {
      const output = (await admission.run(async () =>
        await membersOf(this.task).handler(parsed.data as TInput),
      )) as TOutput;
      const durationMs = Date.now() - startedAt;
      logger.info('Task succeeded', { durationMs, ...admission.logFields });
      return { kind: 'succeeded', output, durationMs };
    } catch (error) {
      if (isWaldeForbiddenError(error)) {
        logger.warn('Task caller refused', { reason: 'forbidden', authOutcome: 'forbidden:handler', ...admission.logFields });
        return { kind: 'forbidden', message: `Forbidden: ${error.message}` };
      }
      return this.failed(logger, errorId, error, Date.now() - startedAt);
    }
  }

  private failed(logger: ITaskLogger, errorId: string, error: unknown, durationMs: number): TaskExecutionOutcome<TOutput> & { kind: 'failed' } {
    const failure = toError(error);
    // The only place the failure's details are kept: a deployed Task answers
    // `Internal error` with the error id, and `errorId` finds this line alone.
    logger.error('Task failed', {
      errorId,
      errorName: failure.name,
      errorMessage: failure.message,
      errorStack: failure.stack,
      durationMs,
    });
    return { kind: 'failed', error: failure, message: failure.message, durationMs };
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
