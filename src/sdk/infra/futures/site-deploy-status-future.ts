import { Future, Result } from '@/std';

import type { CloudDeployStatus } from '@/sdk/domain/entities/cloud-deploy-status';
import type { WaldeError } from '@/sdk/domain/errors';
import { ReadCloudDeployStatus } from '@/sdk/domain/interactors/cloud/read-cloud-deploy-status';
import type { CloudApiDeploysRepository } from '@/sdk/domain/ports/out/cloud-api-deploys-repository';

export interface SiteDeployStatusFutureParams {
  readonly cloudApiDeploysRepo: CloudApiDeploysRepository;
  readonly siteId: string;
  readonly deployId: string;
}

/** `site({ id }).deploy({ deployId }).status()`: where one deploy stands. */
export class SiteDeployStatusFuture extends Future<CloudDeployStatus, never> {
  private readonly params: SiteDeployStatusFutureParams;

  constructor(params: SiteDeployStatusFutureParams) {
    super({ parent: undefined as never });
    this.params = params;
  }

  async resolve(): Promise<Result<CloudDeployStatus, WaldeError>> {
    return await new ReadCloudDeployStatus(this.params.cloudApiDeploysRepo).execute({
      siteId: this.params.siteId,
      deployId: this.params.deployId,
    });
  }
}
