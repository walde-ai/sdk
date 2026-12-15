import { Future, Result } from '@/std';

import type { SiteStoreSummary } from '@/sdk/domain/entities/site-store';
import { ListSiteStores } from '@/sdk/domain/interactors/site-store/list-site-stores';
import type { StoreAdminRepository } from '@/sdk/domain/ports/out/store-admin-repository';

export interface SiteStoresListFutureParams {
  readonly storeAdminRepo: StoreAdminRepository;
  readonly siteId: string;
}

export class SiteStoresListFuture extends Future<SiteStoreSummary[], never> {
  private readonly storeAdminRepo: StoreAdminRepository;
  private readonly siteId: string;

  constructor(params: SiteStoresListFutureParams) {
    super({ parent: undefined as never });
    this.storeAdminRepo = params.storeAdminRepo;
    this.siteId = params.siteId;
  }

  async resolve(): Promise<Result<SiteStoreSummary[], string>> {
    return await new ListSiteStores(this.storeAdminRepo).execute(this.siteId);
  }
}
