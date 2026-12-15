import { Future, Result } from '@/std';

import type { SiteStoreDocument } from '@/sdk/domain/entities/site-store';
import { PutSiteStoreItem } from '@/sdk/domain/interactors/site-store/put-site-store-item';
import type { StoreAdminRepository } from '@/sdk/domain/ports/out/store-admin-repository';

export interface SiteStorePutFutureParams {
  readonly storeAdminRepo: StoreAdminRepository;
  readonly siteId: string;
  readonly storeName: string;
  readonly document: SiteStoreDocument;
}

export class SiteStorePutFuture extends Future<SiteStoreDocument, never> {
  private readonly storeAdminRepo: StoreAdminRepository;
  private readonly siteId: string;
  private readonly storeName: string;
  private readonly document: SiteStoreDocument;

  constructor(params: SiteStorePutFutureParams) {
    super({ parent: undefined as never });
    this.storeAdminRepo = params.storeAdminRepo;
    this.siteId = params.siteId;
    this.storeName = params.storeName;
    this.document = params.document;
  }

  async resolve(): Promise<Result<SiteStoreDocument, string>> {
    return await new PutSiteStoreItem(this.storeAdminRepo).execute({
      siteId: this.siteId,
      storeName: this.storeName,
      document: this.document,
    });
  }
}
