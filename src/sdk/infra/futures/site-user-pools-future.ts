import { Future, Result } from '@/std';
import type { SiteUserPool } from '@/sdk/domain/entities/site-user-pool';
import type { WaldeError } from '@/sdk/domain/errors';
import { ListSiteUserPools } from '@/sdk/domain/interactors/list-site-user-pools';
import type { SiteRepository } from '@/sdk/domain/ports/out/site-repository';

export interface SiteUserPoolsFutureParams {
  readonly sitesRepo: SiteRepository;
  readonly siteId: string;
}

/**
 * Terminal future returned by `walde.site({ id }).userPools()`.
 * Resolves to `Result<SiteUserPool[], WaldeError>`.
 */
export class SiteUserPoolsFuture extends Future<SiteUserPool[], never> {
  private readonly sitesRepo: SiteRepository;
  private readonly siteId: string;

  constructor(params: SiteUserPoolsFutureParams) {
    super({ parent: undefined as never });
    this.sitesRepo = params.sitesRepo;
    this.siteId = params.siteId;
  }

  async resolve(): Promise<Result<SiteUserPool[], WaldeError>> {
    return await new ListSiteUserPools(this.sitesRepo).execute(this.siteId);
  }
}
