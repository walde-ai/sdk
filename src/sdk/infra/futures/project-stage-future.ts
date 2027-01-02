import { Future, Result } from '@/std';

import { WaldeConfigurationError, WaldeUsageError } from '@/sdk/domain/errors';
import type { AwaitStageDeploymentOutcomeOptions } from '@/sdk/domain/interactors/deploy/await-stage-deployment-outcome';
import type { ProjectDeploymentsRepository } from '@/sdk/domain/ports/out/project-deployments-repository';
import type { StripeRepository } from '@/sdk/domain/ports/out/stripe-repository';
import type { WhatsAppRepository } from '@/sdk/domain/ports/out/whatsapp-repository';

import { requireText, validateChangeId } from './deploy-history-params';
import { StageDeployFuture } from './stage-deploy-future';
import { StageDeploymentFuture } from './stage-deployment-future';
import { StageDeploymentsFuture } from './stage-deployments-future';
import { StageStripeFuture } from './stripe-future';
import { StageWhatsAppFuture } from './whatsapp-future';

export interface ProjectStageFutureParams {
  readonly deploymentsRepo: ProjectDeploymentsRepository;
  readonly projectId: string;
  readonly stageName: string;
  readonly waitOptions?: AwaitStageDeploymentOutcomeOptions;
  readonly whatsappRepo?: WhatsAppRepository;
  readonly stripeRepo?: StripeRepository;
}

/** `project({ id }).stage({ name })`: navigation to one stage's deployments, WhatsApp numbers and Stripe account. */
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

  /** The WhatsApp numbers the stage uses (spec issues/2026-12-23-whatsapp-connector, spec-01): `use` and `release`. */
  whatsapp(): StageWhatsAppFuture {
    const { whatsappRepo, projectId, stageName } = this.params;
    if (!whatsappRepo) throw new WaldeConfigurationError('This admin client has no WhatsApp repository configured.');
    return new StageWhatsAppFuture({ whatsappRepo, projectId, stageName });
  }

  /** The Stripe account the stage uses (spec issues/2026-12-23-stripe-connector, spec-01): `use` and `release`. */
  stripe(): StageStripeFuture {
    const { stripeRepo, projectId, stageName } = this.params;
    if (!stripeRepo) throw new WaldeConfigurationError('This admin client has no Stripe repository configured.');
    return new StageStripeFuture({ stripeRepo, projectId, stageName });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('ProjectStageFuture is a navigation future and cannot be resolved directly. Call .deploy(), .deployment(), .deployments(), .whatsapp() or .stripe().');
  }
}
