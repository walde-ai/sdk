import { Future, Result, err, ok } from '@/std';

import type { StageDeployment, StageDeploymentCompleted } from '@/sdk/domain/entities/stage-deployment';
import { WaldeError } from '@/sdk/domain/errors';
import { WaldeDeployError } from '@/sdk/domain/errors/walde-deploy-error';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import {
  AwaitStageDeploymentOutcome,
  type AwaitStageDeploymentOutcomeOptions,
} from '@/sdk/domain/interactors/deploy/await-stage-deployment-outcome';
import type { ProjectDeploymentsRepository } from '@/sdk/domain/ports/out/project-deployments-repository';

export interface StageDeployFutureParams {
  readonly deploymentsRepo: ProjectDeploymentsRepository;
  readonly projectId: string;
  readonly stageName: string;
  readonly changeId: string;
  readonly waitOptions?: AwaitStageDeploymentOutcomeOptions;
}

/**
 * `project({ id }).stage({ name }).deploy({ changeId })`: a targeted deploy
 * of one recorded change to one stage. `start()` answers as soon as the
 * platform accepts it; `resolve()` also waits for its outcome.
 */
export class StageDeployFuture extends Future<StageDeploymentCompleted, never> {
  constructor(private readonly params: StageDeployFutureParams) {
    super({ parent: undefined as never });
  }

  /**
   * Starts the deployment and answers it in the state `in-progress`. A
   * refusal (a 4xx answer) is a `WaldeDeployError` with the outcome
   * `refused` and the platform's message.
   */
  async start(): Promise<Result<StageDeployment, WaldeError>> {
    try {
      return ok(await this.params.deploymentsRepo.startDeployment({
        projectId: this.params.projectId,
        stageName: this.params.stageName,
        changeId: this.params.changeId,
      }));
    } catch (error) {
      return err(refusalOf(error));
    }
  }

  /**
   * Starts the deployment and waits for its outcome, reading it every five
   * seconds. Errs with `WaldeDeployError`: `refused`, `failed` (with the
   * deployment id and reason), or `unknown` after three failed reads.
   */
  async resolve(): Promise<Result<StageDeploymentCompleted, WaldeError>> {
    const started = await this.start();
    if (started.isErr()) {
      return err(started.unwrapErr());
    }
    const deployment = started.unwrap();
    try {
      return ok(await new AwaitStageDeploymentOutcome(this.params.deploymentsRepo, this.params.waitOptions).execute({
        projectId: this.params.projectId,
        stageName: this.params.stageName,
        deploymentId: deployment.deploymentId,
      }));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

function refusalOf(error: unknown): WaldeError {
  const statusCode = (error as { details?: { statusCode?: unknown } } | null)?.details?.statusCode;
  if (error instanceof Error && typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
    return new WaldeDeployError(error.message, { outcome: 'refused', deploymentId: '' });
  }
  return toWaldeError(error);
}
