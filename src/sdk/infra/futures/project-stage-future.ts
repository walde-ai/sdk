import { Future, Result } from '@/std';

import { WaldeUsageError } from '@/sdk/domain/errors';
import type { AwaitStageDeploymentOutcomeOptions } from '@/sdk/domain/interactors/deploy/await-stage-deployment-outcome';
import type { ProjectDeploymentsRepository } from '@/sdk/domain/ports/out/project-deployments-repository';

import { requireText, validateChangeId } from './deploy-history-params';
import { StageDeployFuture } from './stage-deploy-future';
import { StageDeploymentFuture } from './stage-deployment-future';
import { StageDeploymentsFuture } from './stage-deployments-future';

export interface ProjectStageFutureParams {
  readonly deploymentsRepo: ProjectDeploymentsRepository;
  readonly projectId: string;
  readonly stageName: string;
  readonly waitOptions?: AwaitStageDeploymentOutcomeOptions;
}

/** `project({ id }).stage({ name })`: navigation to one stage's deployments. */
export class ProjectStageFuture extends Future<never, never> {
  constructor(private readonly params: ProjectStageFutureParams) {
    super({ parent: undefined as never });
  }

  /** A targeted deploy of a recorded change (4 to 40 hexadecimal characters) to this stage. */
  deploy(params: { changeId: string }): StageDeployFuture {
    const changeId = validateChangeId(params?.changeId, 'changeId');
    return new StageDeployFuture({ ...this.params, changeId });
  }

  /** One deployment by id, or without one the deployment the stage shows now. */
  deployment(params?: { deploymentId: string }): StageDeploymentFuture {
    const deploymentId = params === undefined ? undefined : requireText(params.deploymentId, 'deploymentId');
    return new StageDeploymentFuture({
      deploymentsRepo: this.params.deploymentsRepo,
      projectId: this.params.projectId,
      stageName: this.params.stageName,
      ...(deploymentId !== undefined ? { deploymentId } : {}),
    });
  }

  /** The stage's deployments. */
  deployments(): StageDeploymentsFuture {
    return new StageDeploymentsFuture({
      deploymentsRepo: this.params.deploymentsRepo,
      projectId: this.params.projectId,
      stageName: this.params.stageName,
    });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('ProjectStageFuture is a navigation future and cannot be resolved directly. Call .deploy(), .deployment() or .deployments().');
  }
}
