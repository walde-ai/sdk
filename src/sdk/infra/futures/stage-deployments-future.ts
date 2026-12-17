import { Future, Result, err, ok } from '@/std';

import type { StageDeploymentsPage } from '@/sdk/domain/entities/stage-deployment';
import { WaldeError, WaldeUsageError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { ProjectDeploymentsRepository } from '@/sdk/domain/ports/out/project-deployments-repository';

import { requireText, validateListLimit } from './deploy-history-params';

export interface StageDeploymentsFutureParams {
  readonly deploymentsRepo: ProjectDeploymentsRepository;
  readonly projectId: string;
  readonly stageName: string;
}

/** `project({ id }).stage({ name }).deployments()`: navigation to a stage's deployments. */
export class StageDeploymentsFuture extends Future<never, never> {
  constructor(private readonly params: StageDeploymentsFutureParams) {
    super({ parent: undefined as never });
  }

  /**
   * The stage's deployments newest first. `limit` is an integer from 1 to
   * 50 and `before` a deployment id; anything else throws
   * `WaldeValidationError` here.
   */
  list(params: { limit: number; before?: string }): StageDeploymentsListFuture {
    const limit = validateListLimit(params?.limit);
    const before = params?.before === undefined ? undefined : requireText(params.before, 'before');
    return new StageDeploymentsListFuture({ ...this.params, limit, before });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('StageDeploymentsFuture is a navigation future and cannot be resolved directly. Call .list({ limit }).');
  }
}

/** `project({ id }).stage({ name }).deployments().list({ limit, before })`. */
export class StageDeploymentsListFuture extends Future<StageDeploymentsPage, never> {
  constructor(private readonly params: StageDeploymentsFutureParams & { limit: number; before?: string }) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<StageDeploymentsPage, WaldeError>> {
    try {
      return ok(await this.params.deploymentsRepo.listDeployments({
        projectId: this.params.projectId,
        stageName: this.params.stageName,
        limit: this.params.limit,
        ...(this.params.before !== undefined ? { before: this.params.before } : {}),
      }));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
