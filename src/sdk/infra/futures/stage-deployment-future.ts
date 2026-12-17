import { Future, Result, err, ok } from '@/std';

import type { StageDeployment } from '@/sdk/domain/entities/stage-deployment';
import { WaldeError, WaldeUsageError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { ProjectDeploymentsRepository } from '@/sdk/domain/ports/out/project-deployments-repository';

export interface StageDeploymentFutureParams {
  readonly deploymentsRepo: ProjectDeploymentsRepository;
  readonly projectId: string;
  readonly stageName: string;
  /** The deployment to read; absent for the stage's live deployment. */
  readonly deploymentId?: string;
}

/**
 * `project({ id }).stage({ name }).deployment({ deploymentId }?)`: navigation
 * to one deployment, or without an id to what the stage shows now.
 */
export class StageDeploymentFuture extends Future<never, never> {
  constructor(private readonly params: StageDeploymentFutureParams) {
    super({ parent: undefined as never });
  }

  /** The deployment, or the stage's live deployment (`deploy/nothing-live` when there is none). */
  status(): StageDeploymentStatusFuture {
    return new StageDeploymentStatusFuture(this.params);
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('StageDeploymentFuture is a navigation future and cannot be resolved directly. Call .status().');
  }
}

/** `project({ id }).stage({ name }).deployment({ deploymentId }?).status()`. */
export class StageDeploymentStatusFuture extends Future<StageDeployment, never> {
  constructor(private readonly params: StageDeploymentFutureParams) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<StageDeployment, WaldeError>> {
    const { deploymentsRepo, projectId, stageName, deploymentId } = this.params;
    try {
      return ok(deploymentId === undefined
        ? await deploymentsRepo.getLiveDeployment({ projectId, stageName })
        : await deploymentsRepo.getDeployment({ projectId, stageName, deploymentId }));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
