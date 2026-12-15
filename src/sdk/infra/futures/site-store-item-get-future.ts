import { Future, Option, Result } from '@/std';

import type { SiteStoreDocument } from '@/sdk/domain/entities/site-store';
import { GetSiteStoreItem } from '@/sdk/domain/interactors/site-store/get-site-store-item';
import type { StoreAdminRepository } from '@/sdk/domain/ports/out/store-admin-repository';

export interface SiteStoreItemGetFutureParams {
  readonly storeAdminRepo: StoreAdminRepository;
  readonly siteId: string;
  readonly storeName: string;
  readonly key: Record<string, string>;
}

export class SiteStoreItemGetFuture extends Future<Option<SiteStoreDocument>, never> {
  private readonly storeAdminRepo: StoreAdminRepository;
  private readonly siteId: string;
  private readonly storeName: string;
  private readonly key: Record<string, string>;

  constructor(params: SiteStoreItemGetFutureParams) {
    super({ parent: undefined as never });
    this.storeAdminRepo = params.storeAdminRepo;
    this.siteId = params.siteId;
    this.storeName = params.storeName;
    this.key = params.key;
  }

  async resolve(): Promise<Result<Option<SiteStoreDocument>, string>> {
    return await new GetSiteStoreItem(this.storeAdminRepo).execute({
      siteId: this.siteId,
      storeName: this.storeName,
      key: this.key,
    });
  }
}
