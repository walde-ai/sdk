import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { ITaskTokenProvider } from '@/sdk/domain/ports/out/task-token-provider';

import type { TaskCallDependencies } from './post-to-walde';
import type { ITaskIdentitySigner } from './sts-task-identity-signer';
import { StsTaskTokenProvider } from './sts-task-token-provider';
import type { TaskCallsDependencies } from './task-calls';

/** One of them is there in all code that the platform runs: Lambda sets the first, and a container gets the second at its start. */
const SIGNS_OF_A_DEPLOYED_TASK: readonly string[] = ['AWS_LAMBDA_FUNCTION_NAME', 'WALDE_ACCESS_ID'];

const API_ENDPOINT = 'WALDE_API_ENDPOINT';

export interface DeployedTaskAccessDependencies extends TaskCallDependencies {
  readonly readEnvironment: (name: string) => string | undefined;
  readonly signer: ITaskIdentitySigner;
}

export interface TaskAccessPurpose {
  /** What the task cannot reach without the access, such as `the cases`. */
  readonly what: string;
  /** The refusal outside a deployed task. */
  readonly notHere: () => WaldeError;
}

/**
 * How the code of a deployed task reaches the platform. It looks at the
 * environment before anything else: the credentials that a developer has on
 * their own machine are never used to sign. All calls of the process share
 * one token.
 */
export class DeployedTaskAccess {
  private tokens: ITaskTokenProvider | null = null;

  constructor(private readonly dependencies: DeployedTaskAccessDependencies) {}

  forCalls({ what, notHere }: TaskAccessPurpose): TaskCallsDependencies {
    const { readEnvironment, signer, ...calls } = this.dependencies;
    if (!SIGNS_OF_A_DEPLOYED_TASK.some((name) => (readEnvironment(name) ?? '') !== '')) {
      throw notHere();
    }
    const endpoint = readEnvironment(API_ENDPOINT) ?? '';
    if (endpoint === '') {
      throw new WaldeConfigurationError(`${API_ENDPOINT} is not set, so this task cannot reach ${what}. Push the site again.`, { variable: API_ENDPOINT });
    }
    this.tokens ??= new StsTaskTokenProvider({ ...calls, endpoint, signer });
    return { ...calls, endpoint, tokens: this.tokens };
  }
}
