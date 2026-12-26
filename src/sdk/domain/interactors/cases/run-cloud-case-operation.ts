import { WaldeCases } from '@/sdk/domain/entities/grant/case-grant';
import type { WaldeCaseCapability } from '@/sdk/domain/entities/grant/case-grant';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { WaldeCaseAccessError } from '@/sdk/domain/errors';
import type { ITaskCaseRepository, ITaskCaseRepositoryFactory, TaskCaseInvocation } from '@/sdk/domain/ports/out/task-case-repository';

export interface RunCloudCaseOperationDependencies {
  readonly grants: WaldeGrantSet;
  readonly repositories: () => ITaskCaseRepositoryFactory;
  /** The invocation in progress. It throws outside one. */
  readonly invocation: () => TaskCaseInvocation;
}

export interface CloudCaseOperation<Answer> {
  /** The method of the chain, as its developer wrote it. */
  readonly operation: string;
  readonly capability: WaldeCaseCapability;
  readonly work: (cases: ITaskCaseRepository) => Promise<Answer>;
}

/**
 * Runs one operation on cases for a handler. The grant is checked here too,
 * before any request, because the push does not check the types of a project.
 */
export class RunCloudCaseOperation {
  constructor(private readonly dependencies: RunCloudCaseOperationDependencies) {}

  async execute<Answer>({ operation, capability, work }: CloudCaseOperation<Answer>): Promise<Answer> {
    const { grants, repositories, invocation } = this.dependencies;
    const capabilities = grants.capabilitiesOf(WaldeCases) as readonly WaldeCaseCapability[];
    if (!grants.covers(WaldeCases, capability)) {
      const { handlerName: handler } = grants;
      throw new WaldeCaseAccessError(
        `The handler ${handler} does not grant ${capability} on cases, which ${operation} needs. Add WaldeCases.grant().${capability}() to its readonly permissions.`,
        { handler, operation, capability, grantedCapabilities: [...capabilities] },
      );
    }
    return await work(repositories().create({ ...invocation(), capabilities }));
  }
}
