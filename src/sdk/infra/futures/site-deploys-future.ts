import { Future, Result } from '@/std';

import { WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import type { CloudApiDeploysRepository } from '@/sdk/domain/ports/out/cloud-api-deploys-repository';

import { SiteDeploysListFuture } from './site-deploys-list-future';

/** The largest `limit` the list of a site's deploys accepts. */
export const CLOUD_DEPLOY_LIST_MAX_LIMIT = 50;

export interface SiteDeploysFutureParams {
  readonly cloudApiDeploysRepo: CloudApiDeploysRepository;
  readonly siteId: string;
}

/** `site({ id }).deploys()`: navigation to the list of a site's cloud code deploys. */
export class SiteDeploysFuture extends Future<never, never> {
  private readonly params: SiteDeploysFutureParams;

  constructor(params: SiteDeploysFutureParams) {
    super({ parent: undefined as never });
    this.params = params;
  }

  /**
   * The latest deploys, newest first. `limit` is an integer from 1 to 50;
   * any other value throws `WaldeValidationError` here.
   */
  list(params: { limit: number }): SiteDeploysListFuture {
    const limit = params?.limit;
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > CLOUD_DEPLOY_LIST_MAX_LIMIT) {
      throw new WaldeValidationError(`limit must be an integer from 1 to ${CLOUD_DEPLOY_LIST_MAX_LIMIT}.`, { limit });
    }
    return new SiteDeploysListFuture({ ...this.params, limit });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('SiteDeploysFuture is a navigation future and cannot be resolved directly. Call .list({ limit }).');
  }
}
