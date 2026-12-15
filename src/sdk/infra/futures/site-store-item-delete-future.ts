import { Future, Result } from '@/std';

import { DeleteSiteStoreItem } from '@/sdk/domain/interactors/site-store/delete-site-store-item';
import type { StoreAdminRepository } from '@/sdk/domain/ports/out/store-admin-repository';

export interface SiteStoreItemDeleteFutureParams {
  readonly storeAdminRepo: StoreAdminRepository;
  readonly siteId: string;
  readonly storeName: string;
  readonly key: Record<string, string>;
}

export class SiteStoreItemDeleteFuture extends Future<void, never> {
  private readonly storeAdminRepo: StoreAdminRepository;
  private readonly siteId: string;
  private readonly storeName: string;
  private readonly key: Record<string, string>;

  constructor(params: SiteStoreItemDeleteFutureParams) {
    super({ parent: undefined as never });
    this.storeAdminRepo = params.storeAdminRepo;
    this.siteId = params.siteId;
    this.storeName = params.storeName;
    this.key = params.key;
  }

  async resolve(): Promise<Result<void, string>> {
    return await new DeleteSiteStoreItem(this.storeAdminRepo).execute({
      siteId: this.siteId,
      storeName: this.storeName,
      key: this.key,
    });
  }
}
