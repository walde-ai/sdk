import { Future, Result } from '@/std';

import { WaldeUsageError } from '@/sdk/domain/errors';
import type { StoreAdminRepository } from '@/sdk/domain/ports/out/store-admin-repository';

import { SiteStoreItemDeleteFuture } from './site-store-item-delete-future';
import { SiteStoreItemGetFuture } from './site-store-item-get-future';

export interface SiteStoreItemFutureParams {
  readonly storeAdminRepo: StoreAdminRepository;
  readonly siteId: string;
  readonly storeName: string;
  readonly key: Record<string, string>;
}

export class SiteStoreItemFuture extends Future<never, never> {
  private readonly storeAdminRepo: StoreAdminRepository;
  private readonly siteId: string;
  private readonly storeName: string;
  private readonly key: Record<string, string>;

  constructor(params: SiteStoreItemFutureParams) {
    super({ parent: undefined as never });
    this.storeAdminRepo = params.storeAdminRepo;
    this.siteId = params.siteId;
    this.storeName = params.storeName;
    this.key = params.key;
  }

  get(): SiteStoreItemGetFuture {
    return new SiteStoreItemGetFuture({
      storeAdminRepo: this.storeAdminRepo,
      siteId: this.siteId,
      storeName: this.storeName,
      key: this.key,
    });
  }

  delete(): SiteStoreItemDeleteFuture {
    return new SiteStoreItemDeleteFuture({
      storeAdminRepo: this.storeAdminRepo,
      siteId: this.siteId,
      storeName: this.storeName,
      key: this.key,
    });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('SiteStoreItemFuture is a navigation future and cannot be resolved directly. Call .get() or .delete().');
  }
}
