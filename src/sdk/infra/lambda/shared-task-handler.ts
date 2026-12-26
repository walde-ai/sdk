import type { TaskKind } from '@/sdk/domain/entities/task-context';
import type { BaseTriggerSource } from '@/sdk/domain/entities/task-invocation';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import { errorLogFields, toError } from '@/sdk/domain/entities/thrown-error';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { ISharedInvocationSelector, SharedInvocation } from '@/sdk/domain/ports/in/shared-invocation-selector';
import type { TaskHostContext } from '@/sdk/domain/ports/in/task-host-context';
import { ConnectorCallSelector } from '@/sdk/infra/runtime/connector-call-selector';
import { HttpRouteSelector } from '@/sdk/infra/runtime/http-route-selector';
import { JsonTaskLogger, taskLogSiteFromEnvironment } from '@/sdk/infra/runtime/json-task-logger';
import type { RuntimeTaskInstance, TaskLoggerFactory } from '@/sdk/infra/runtime/task-runtime';
import { WorkflowStepSelector } from '@/sdk/infra/runtime/workflow-step-selector';
import { createTaskHandler, type TaskHandlerDependencies, type WaldeTaskHandler } from './walde-task-handler';

/** One task of a shared Lambda, as the generated entry lists it. */
export interface SharedTaskEntry {
  readonly name: string;
  readonly kind: TaskKind;
  /** The route the task is served at; absent for a task that is not reached over HTTP. */
  readonly routeName?: string;
  /** Loads the task's module and constructs it; called at the task's first invocation. */
  readonly load: () => Promise<RuntimeTaskInstance>;
}

export interface SharedTaskHandlerOptions<TSource extends BaseTriggerSource<string, unknown>> extends TaskHandlerDependencies<TSource> {
  readonly tasks: readonly SharedTaskEntry[];
  /** The project's user pool classes; each task checks its callers against them with a gate of its own. */
  readonly userPools: readonly WaldeUserPoolClass[];
}

/** A task after its first use: its handler, or why its module did not load. */
type LoadedTask<TSource extends BaseTriggerSource<string, unknown>> =
  | { readonly ok: true; readonly handler: WaldeTaskHandler<TSource> }
  | { readonly ok: false; readonly error: Error };

/** The kind of the task that an invocation of each trigger is for, when the Lambda does not hold it. */
const TASK_KIND_BY_TRIGGER: ReadonlyMap<string, TaskKind> = new Map([['http-api', 'api'], ['workflow-step', 'task'], ['connector-call', 'connector-tool']]);

/**
 * The entry point of a Lambda several tasks share. A selector chooses the
 * task, and the task's own handler receives the untouched event: its caller
 * gate, its schema, its environment and its logger are those of a Lambda of
 * its own.
 *
 * A task's module is loaded at its first invocation, so one that throws while
 * loading fails its own task alone. esbuild runs such a module only once and
 * would answer it incomplete the next time, so the failure is kept and
 * answered until the process ends.
 */
export class SharedTaskHandler<TSource extends BaseTriggerSource<string, unknown> = BaseTriggerSource<string, unknown>> {
  private readonly tasks: ReadonlyMap<string, SharedTaskEntry>;
  private readonly loaded = new Map<string, Promise<LoadedTask<TSource>>>();

  constructor(
    private readonly options: SharedTaskHandlerOptions<TSource>,
    /** Asked in order; the first that knows the event's transport decides. */
    private readonly selectors: readonly ISharedInvocationSelector[],
    private readonly loggerFactory: TaskLoggerFactory,
  ) {
    this.tasks = new Map(options.tasks.map((task) => [task.name, task]));
  }

  async handle(rawEvent: unknown, host?: TaskHostContext): Promise<unknown> {
    const invocation = this.select(rawEvent, host);
    const task = invocation.taskName === undefined ? undefined : this.tasks.get(invocation.taskName);
    if (task === undefined) {
      return this.refuseUnknownRoute(invocation);
    }
    const loaded = await this.load(task);
    return loaded.ok ? await loaded.handler.handle(rawEvent, host) : this.answerLoadFailure(invocation, task, loaded.error);
  }

  private select(rawEvent: unknown, host: TaskHostContext | undefined): SharedInvocation {
    for (const selector of this.selectors) {
      const invocation = selector.select(rawEvent, host);
      if (invocation !== undefined) {
        return invocation;
      }
    }
    const names = [...this.tasks.keys()].join(', ');
    throw new WaldeConfigurationError(
      `The shared Lambda of ${names} received an invocation that no transport it serves recognizes.`,
      { tasks: names },
    );
  }

  private load(task: SharedTaskEntry): Promise<LoadedTask<TSource>> {
    let loaded = this.loaded.get(task.name);
    if (loaded === undefined) {
      const { tasks: _tasks, ...dependencies } = this.options;
      loaded = Promise.resolve()
        .then(() => task.load())
        .then(
          (instance): LoadedTask<TSource> => ({
            ok: true,
            handler: createTaskHandler<TSource>(instance, { ...dependencies, taskName: task.name, defaultTaskKind: task.kind }),
          }),
        )
        .catch((error: unknown): LoadedTask<TSource> => ({ ok: false, error: toError(error) }));
      this.loaded.set(task.name, loaded);
    }
    return loaded;
  }

  /** A route that reaches a Lambda without its task is a fault of the deploy, never of the caller. */
  private refuseUnknownRoute(invocation: SharedInvocation): unknown {
    const message = `The shared Lambda of ${[...this.tasks.keys()].join(', ')} runs no task for this invocation.`;
    const taskKind = TASK_KIND_BY_TRIGGER.get(invocation.triggerKind) ?? 'api';
    this.loggerFactory({ execution: { id: invocation.errorId, taskName: '', taskKind }, triggerKind: invocation.triggerKind })
      .warn('Task misconfigured', { errorId: invocation.errorId, reason: 'unknown-route', ...invocation.logFields, errorMessage: message });
    return invocation.complete({ kind: 'misconfigured', reason: 'unknown-route', message, error: new WaldeConfigurationError(message, { ...invocation.logFields }) });
  }

  private answerLoadFailure(invocation: SharedInvocation, task: SharedTaskEntry, error: Error): unknown {
    const fields = errorLogFields(error);
    this.loggerFactory({ execution: { id: invocation.errorId, taskName: task.name, taskKind: task.kind }, triggerKind: invocation.triggerKind })
      .error('Task failed', { errorId: invocation.errorId, ...fields, durationMs: 0 });
    if (invocation.triggerKind !== 'http-api') {
      // `failed` tells a run and the engine that the handler ran.
      const message = `The module of ${task.name} did not load: ${fields.errorMessage}`;
      return invocation.complete({ kind: 'misconfigured', reason: 'unknown-route', message, error });
    }
    return invocation.complete({ kind: 'failed', error, message: fields.errorMessage, durationMs: 0 });
  }
}

/**
 * Wraps the tasks of a shared Lambda in its handler, with the production
 * defaults of `createTaskHandler`. The bundle builder generates the call.
 */
export function createSharedTaskHandler<TSource extends BaseTriggerSource<string, unknown> = BaseTriggerSource<string, unknown>>(
  options: SharedTaskHandlerOptions<TSource>,
): SharedTaskHandler<TSource> {
  const site = taskLogSiteFromEnvironment();
  return new SharedTaskHandler(
    options,
    [
      new HttpRouteSelector(options.tasks.flatMap((task) => (task.routeName === undefined ? [] : [{ taskName: task.name, routeName: task.routeName }]))),
      new WorkflowStepSelector(),
      new ConnectorCallSelector(),
    ],
    options.loggerFactory ?? ((binding) => new JsonTaskLogger(binding, undefined, site)),
  );
}
