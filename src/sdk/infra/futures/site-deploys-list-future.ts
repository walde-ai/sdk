import { Future, Result } from '@/std';

import type { CloudDeploySummary } from '@/sdk/domain/entities/cloud-deploy-status';
import type { WaldeError } from '@/sdk/domain/errors';
import { ListCloudDeploys } from '@/sdk/domain/interactors/cloud/list-cloud-deploys';
import type { CloudApiDeploysRepository } from '@/sdk/domain/ports/out/cloud-api-deploys-repository';

export interface SiteDeploysListFutureParams {
  readonly cloudApiDeploysRepo: CloudApiDeploysRepository;
  readonly siteId: string;
  readonly limit: number;
}

/** `site({ id }).deploys().list({ limit })`: the latest deploys of a site, newest first. */
export class SiteDeploysListFuture extends Future<CloudDeploySummary[], never> {
  private readonly params: SiteDeploysListFutureParams;

  constructor(params: SiteDeploysListFutureParams) {
    super({ parent: undefined as never });
    this.params = params;
  }

  async resolve(): Promise<Result<CloudDeploySummary[], WaldeError>> {
    return await new ListCloudDeploys(this.params.cloudApiDeploysRepo).execute({
      siteId: this.params.siteId,
      limit: this.params.limit,
    });
  }
}
