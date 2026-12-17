import { Future, Result } from '@/std';

import { WaldeUsageError } from '@/sdk/domain/errors';
import type { CloudApiDeploysRepository } from '@/sdk/domain/ports/out/cloud-api-deploys-repository';

import { SiteDeployStatusFuture } from './site-deploy-status-future';

export interface SiteDeployFutureParams {
  readonly cloudApiDeploysRepo: CloudApiDeploysRepository;
  readonly siteId: string;
  readonly deployId: string;
}

/** `site({ id }).deploy({ deployId })`: navigation to one cloud code deploy of a site. */
export class SiteDeployFuture extends Future<never, never> {
  private readonly params: SiteDeployFutureParams;

  constructor(params: SiteDeployFutureParams) {
    super({ parent: undefined as never });
    this.params = params;
  }

  /** Where the deploy stands; `unconfirmed` on a platform without the status route. */
  status(): SiteDeployStatusFuture {
    return new SiteDeployStatusFuture(this.params);
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('SiteDeployFuture is a navigation future and cannot be resolved directly. Call .status().');
  }
}
