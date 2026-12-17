import type { StageDeployment, StageDeploymentCompleted } from '@/sdk/domain/entities/stage-deployment';
import { WaldeDeployError } from '@/sdk/domain/errors/walde-deploy-error';
import type { ProjectDeploymentsRepository } from '@/sdk/domain/ports/out/project-deployments-repository';

/** How often the wait reads the deployment. */
export const STAGE_DEPLOYMENT_POLL_INTERVAL_MS = 5_000;
/** Consecutive reads that may fail before the wait gives up. */
export const STAGE_DEPLOYMENT_READ_ATTEMPTS = 3;

export interface AwaitStageDeploymentOutcomeOptions {
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * `AwaitStageDeploymentOutcome` reads one deployment every five seconds until
 * it is terminal. It answers a completed deployment and throws a
 * `WaldeDeployError` for a failed one (`failed`) and after three consecutive
 * failed reads (`unknown`). It sets no deadline of its own: the platform
 * answers an `in-progress` deployment as failed (`no-outcome`) 75 minutes
 * after its request.
 */
export class AwaitStageDeploymentOutcome {
  private readonly pollIntervalMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly repo: ProjectDeploymentsRepository,
    options: AwaitStageDeploymentOutcomeOptions = {},
  ) {
    this.pollIntervalMs = options.pollIntervalMs ?? STAGE_DEPLOYMENT_POLL_INTERVAL_MS;
    this.sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  }

  async execute(input: { projectId: string; stageName: string; deploymentId: string }): Promise<StageDeploymentCompleted> {
    let failedReads = 0;
    while (true) {
      let deployment: StageDeployment | null = null;
      try {
        deployment = await this.repo.getDeployment(input);
        failedReads = 0;
      } catch (error) {
        failedReads += 1;
        if (failedReads >= STAGE_DEPLOYMENT_READ_ATTEMPTS) {
          const cause = error instanceof Error ? error.message : String(error);
          throw new WaldeDeployError(
            `Could not read the outcome of the deployment ${input.deploymentId}: ${cause}`,
            { outcome: 'unknown', deploymentId: input.deploymentId },
          );
        }
      }

      if (deployment !== null) {
        if (deployment.state === 'completed') {
          return deployment;
        }
        if (deployment.state === 'failed') {
          throw new WaldeDeployError(`${deployment.reason}: ${deployment.message}`, {
            outcome: 'failed',
            deploymentId: deployment.deploymentId,
            reason: deployment.reason,
          });
        }
      }
      await this.sleep(this.pollIntervalMs);
    }
  }
}
