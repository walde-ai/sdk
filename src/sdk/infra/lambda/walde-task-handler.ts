import { declaresRawRequest } from '@/sdk/domain/entities/raw-request';
import type { TaskKind } from '@/sdk/domain/entities/task-context';
import type { BaseTriggerSource } from '@/sdk/domain/entities/task-invocation';
import type { TaskHostContext } from '@/sdk/domain/ports/in/task-host-context';
import type { ITaskContextProvider } from '@/sdk/domain/ports/out/task-context-provider';
import type { ITaskCallerGate } from '@/sdk/domain/ports/out/task-caller-gate';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import { WaldeTask } from '@/sdk/domain/entities/task';
import type { IDeadLetterForwarder } from '@/sdk/domain/ports/out/dead-letter-forwarder';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { SqsDeadLetterForwarder } from '@/sdk/infra/adapters/sqs-dead-letter-forwarder';
import { DefaultInvocationAdapterRegistryFactory } from '@/sdk/infra/runtime/default-invocation-adapter-registry';
import { JsonTaskLogger, taskLogSiteFromEnvironment } from '@/sdk/infra/runtime/json-task-logger';
import type { TaskLogSite } from '@/sdk/infra/runtime/json-task-logger';
import { nodeTaskCaseFactory } from '@/sdk/infra/runtime/case/node-task-case-factory';
import type { TaskCaseFactory } from '@/sdk/infra/runtime/case/task-case-run';
import { nodeDeclaredEnvironmentProvider } from '@/sdk/infra/runtime/node-declared-environment-provider';
import { nodeTaskContextProvider } from '@/sdk/infra/runtime/node-task-context-provider';
import { TaskRuntime } from '@/sdk/infra/runtime/task-runtime';
import { isSqsEvent, unwrapSqsEvent } from '@/sdk/infra/runtime/queued-invocation';
import type { RuntimeTaskInstance, TaskCloudFactory, TaskLoggerFactory, TaskSiteFactory } from '@/sdk/infra/runtime/task-runtime';
import type { InvocationAdapterRegistry } from '@/sdk/domain/entities/invocation-adapter-registry';
import { ApiCallerGate } from '@/sdk/infra/runtime/api-caller-gate';
import { MakeWaldeCloud, readTaskSite } from '@/sdk/make-walde-cloud';

/** The pieces of the runtime a composition root may replace; each defaults to the Node production one. */
export interface TaskHandlerDependencies<TSource extends BaseTriggerSource<string, unknown>> {
  /** The adapters of the task's transports; the default registry serves every production trigger kind over the forwarder given. */
  readonly adapters?: InvocationAdapterRegistry<TSource>;
  readonly contextProvider?: ITaskContextProvider;
  readonly callerGate?: ITaskCallerGate;
  readonly loggerFactory?: TaskLoggerFactory;
  readonly cloudFactory?: TaskCloudFactory;
  readonly siteFactory?: TaskSiteFactory;
  readonly caseFactory?: TaskCaseFactory;
  /**
   * Where a record the task will not run goes, for the schedule and event
   * triggers: the default forwards to the dead-letter queue through SQS; a
   * local dev server and the tests replace it.
   */
  readonly deadLetterForwarder?: IDeadLetterForwarder;
}

export interface TaskHandlerOptions<TSource extends BaseTriggerSource<string, unknown>> extends TaskHandlerDependencies<TSource> {
  /** The name the Task is deployed and logged under: its file's name. */
  readonly taskName: string;
  /** The kind read for an instance that declares none, as a duck-typed class does not. */
  readonly defaultTaskKind: TaskKind;
  /** The project's user pool classes, which the production caller gate verifies callers against; empty when it declares none. */
  readonly userPools: readonly WaldeUserPoolClass[];
  /**
   * Whether a `500` carries the error's own message. Only `walde dev` sets it;
   * a deployed bundle leaves it unset, so its callers read `Internal error`
   * and a request id while the details go to the Task's log.
   */
  readonly exposeErrorDetails?: boolean;
}

/**
 * The entry point of a deployed Task's Lambda: the bundle exports its
 * `handle` as the function handler. Every event goes through the task
 * runtime and comes back through the adapter that decoded it, so a Lambda
 * serves every trigger its Task declares without the bundle knowing any of
 * them.
 *
 * An SQS event is unwrapped to its one record before the runtime sees it:
 * the platform creates a task's event source mappings with a batch size of
 * 1, so one invocation is one message, one outcome and one acknowledgment.
 * An SQS event with any other count is a configuration error of the
 * deployment, thrown so no record of it is acknowledged.
 *
 * The second argument is Lambda's context, or what the runner of a container
 * gives in its place.
 */
export class WaldeTaskHandler<TSource extends BaseTriggerSource<string, unknown> = BaseTriggerSource<string, unknown>> {
  constructor(private readonly runtime: TaskRuntime<unknown, unknown, TSource>) {}

  async handle(rawEvent: unknown, host?: TaskHostContext): Promise<unknown> {
    return await this.runtime.handle(isSqsEvent(rawEvent) ? unwrapSqsEvent(rawEvent) : rawEvent, host);
  }
}

/** The production logger factory: JSON lines stamped with the Lambda's site and tenant. */
function loggerWithSite(site: TaskLogSite): TaskLoggerFactory {
  return (binding) => new JsonTaskLogger(binding, undefined, site);
}

/**
 * Wraps a Task instance in its Lambda handler. The bundle builder generates
 * the call with the Task's name and the kind the push read; the defaults are
 * the production ones — the HTTP, schedule and event adapters (the last two
 * forwarding dead letters through SQS), the Node context provider, the
 * caller gate over the project's user pools, the JSON logger,
 * `MakeWaldeCloud()` as the outbound surface, the address of the stage from
 * the environment, and the files of a case over HTTP.
 */
export function createTaskHandler<TSource extends BaseTriggerSource<string, unknown> = BaseTriggerSource<string, unknown>>(
  task: WaldeTask<unknown, unknown, TSource> | RuntimeTaskInstance,
  options: TaskHandlerOptions<TSource>,
): WaldeTaskHandler<TSource> {
  const runtime = new TaskRuntime<unknown, unknown, TSource>(
    task,
    {
      adapters: options.adapters
        // The default registry serves the production trigger kinds; a caller
        // that names another source supplies its own adapters.
        ?? (new DefaultInvocationAdapterRegistryFactory().create({
          taskName: options.taskName,
          deadLetterForwarder: options.deadLetterForwarder ?? new SqsDeadLetterForwarder(),
          httpApi: { exposeErrorDetails: options.exposeErrorDetails === true, rawRequest: declaresRawRequest(task) },
        }) as unknown as InvocationAdapterRegistry<TSource>),
      contextProvider: options.contextProvider ?? nodeTaskContextProvider,
      declaredEnvironmentProvider: nodeDeclaredEnvironmentProvider,
      callerGate: options.callerGate ?? new ApiCallerGate(options.userPools),
      loggerFactory: options.loggerFactory ?? loggerWithSite(taskLogSiteFromEnvironment()),
      cloudFactory: options.cloudFactory ?? (() => MakeWaldeCloud()),
      siteFactory: options.siteFactory ?? readTaskSite,
      caseFactory: options.caseFactory ?? nodeTaskCaseFactory,
    },
    { taskName: options.taskName, defaultTaskKind: options.defaultTaskKind },
  );
  return new WaldeTaskHandler(runtime);
}
