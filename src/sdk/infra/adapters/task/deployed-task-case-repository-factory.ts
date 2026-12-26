import { casesNotAvailable } from '@/sdk/domain/entities/case/cases-not-available';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { ITaskCaseRepository, ITaskCaseRepositoryFactory, TaskCaseInvocation } from '@/sdk/domain/ports/out/task-case-repository';
import type { ITaskTokenProvider } from '@/sdk/domain/ports/out/task-token-provider';

import { HttpTaskCaseRepository } from './http-task-case-repository';
import type { TaskCallDependencies } from './post-to-walde';
import type { ITaskIdentitySigner } from './sts-task-identity-signer';
import { StsTaskTokenProvider } from './sts-task-token-provider';

/** One of them is there in all code that the platform runs: Lambda sets the first, and a container gets the second at its start. */
const SIGNS_OF_A_DEPLOYED_TASK: readonly string[] = ['AWS_LAMBDA_FUNCTION_NAME', 'WALDE_ACCESS_ID'];

const API_ENDPOINT = 'WALDE_API_ENDPOINT';

export interface DeployedTaskCaseRepositoryFactoryDependencies extends TaskCallDependencies {
  readonly readEnvironment: (name: string) => string | undefined;
  readonly signer: ITaskIdentitySigner;
}

/**
 * The cases of the site for a deployed task. It looks at the environment
 * before anything else: the credentials that a developer has on their own
 * machine are never used to sign.
 */
export class DeployedTaskCaseRepositoryFactory implements ITaskCaseRepositoryFactory {
  private tokens: ITaskTokenProvider | null = null;

  constructor(private readonly dependencies: DeployedTaskCaseRepositoryFactoryDependencies) {}

  create(invocation: TaskCaseInvocation): ITaskCaseRepository {
    const { readEnvironment, signer, ...calls } = this.dependencies;
    if (!SIGNS_OF_A_DEPLOYED_TASK.some((name) => (readEnvironment(name) ?? '') !== '')) {
      throw casesNotAvailable();
    }
    const endpoint = readEnvironment(API_ENDPOINT) ?? '';
    if (endpoint === '') {
      throw new WaldeConfigurationError(`${API_ENDPOINT} is not set, so this task cannot reach the cases. Push the site again.`, { variable: API_ENDPOINT });
    }
    this.tokens ??= new StsTaskTokenProvider({ ...calls, endpoint, signer });
    return new HttpTaskCaseRepository({ ...calls, endpoint, tokens: this.tokens }, invocation);
  }
}
