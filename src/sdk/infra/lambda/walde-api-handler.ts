import { WaldeApi } from '@/sdk/domain/entities/api';
import { declaresRawRequest } from '@/sdk/domain/entities/raw-request';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import { HttpApiInvocationAdapter } from '@/sdk/infra/runtime/http-api-invocation-adapter';
import type { LambdaProxyResult } from '@/sdk/infra/runtime/http-api-invocation-adapter';
import { InvocationAdapterRegistry } from '@/sdk/domain/entities/invocation-adapter-registry';
import { TaskRuntime } from '@/sdk/infra/runtime/task-runtime';
import { JsonTaskLogger, taskLogSiteFromEnvironment } from '@/sdk/infra/runtime/json-task-logger';
import { nodeTaskCaseFactory } from '@/sdk/infra/runtime/case/node-task-case-factory';
import { nodeDeclaredEnvironmentProvider } from '@/sdk/infra/runtime/node-declared-environment-provider';
import { nodeTaskContextProvider } from '@/sdk/infra/runtime/node-task-context-provider';
import { ApiCallerGate } from '@/sdk/infra/runtime/api-caller-gate';
import type { HttpApiTriggerSource } from '@/sdk/domain/entities/task-invocation';
import { MakeWaldeCloud, readTaskSite } from '@/sdk/make-walde-cloud';

export type { LambdaProxyResult } from '@/sdk/infra/runtime/http-api-invocation-adapter';

export interface WaldeApiHandlerOptions {
  /** The project's user pool classes, which the caller gate verifies callers against; empty when it declares none. */
  readonly userPools: readonly WaldeUserPoolClass[];
}

/**
 * The wrapper the bundles built before the task abstraction were compiled
 * around: an instance of a Cloud API, served over HTTP. It delegates to the
 * task runtime with the HTTP adapter and the caller gate over the project's
 * user pools, so a Cloud API behaves exactly as a Task of kind `api` does,
 * and the two share one implementation of the request contract.
 *
 * New code wraps a Task with `createTaskHandler`; this class stays for the
 * bundles and the callers that name it.
 */
export class WaldeApiHandler<TInput = unknown, TOutput = unknown> {
  private readonly runtime: TaskRuntime<TInput, TOutput, HttpApiTriggerSource>;

  constructor(api: WaldeApi<TInput, TOutput>, options: WaldeApiHandlerOptions) {
    const name = api.constructor?.name ?? 'WaldeApi';
    const site = taskLogSiteFromEnvironment();
    this.runtime = new TaskRuntime<TInput, TOutput, HttpApiTriggerSource>(
      api,
      {
        adapters: new InvocationAdapterRegistry<HttpApiTriggerSource>([new HttpApiInvocationAdapter({ rawRequest: declaresRawRequest(api) })]),
        contextProvider: nodeTaskContextProvider,
        declaredEnvironmentProvider: nodeDeclaredEnvironmentProvider,
        callerGate: new ApiCallerGate(options.userPools),
        loggerFactory: (binding) => new JsonTaskLogger(binding, undefined, site),
        cloudFactory: () => MakeWaldeCloud(),
        siteFactory: readTaskSite,
        caseFactory: nodeTaskCaseFactory,
      },
      // A class wrapped directly is a Cloud API: the wrapper is the HTTP one.
      { taskName: name, defaultTaskKind: 'api' },
    );
  }

  async handle(rawEvent: unknown): Promise<LambdaProxyResult> {
    return (await this.runtime.handle(rawEvent)) as LambdaProxyResult;
  }
}
