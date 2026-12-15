import { Future, Result } from '@/std';

import { WaldeConfigurationError, WaldeUsageError } from '@/sdk/domain/errors';
import type { StoreAdminRepository } from '@/sdk/domain/ports/out/store-admin-repository';

import { SiteStoreFuture } from './site-store-future';
import { SiteStoresListFuture } from './site-stores-list-future';

const STORE_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

export interface SiteStoresFutureParams {
  readonly storeAdminRepo: StoreAdminRepository;
  readonly siteId: string;
}

export class SiteStoresFuture extends Future<never, never> {
  private readonly storeAdminRepo: StoreAdminRepository;
  private readonly siteId: string;

  constructor(params: SiteStoresFutureParams) {
    super({ parent: undefined as never });
    this.storeAdminRepo = params.storeAdminRepo;
    this.siteId = params.siteId;
  }

  list(): SiteStoresListFuture {
    return new SiteStoresListFuture({
      storeAdminRepo: this.storeAdminRepo,
      siteId: this.siteId,
    });
  }

  store(params: { name: string }): SiteStoreFuture {
    if (typeof params?.name !== 'string' || !STORE_NAME_PATTERN.test(params.name)) {
      throw new WaldeConfigurationError(
        `Invalid store name "${String(params?.name)}": a store name must be one to sixty lowercase letters, digits or dashes and never start or end with a dash.`,
        { storeName: params?.name },
      );
    }
    return new SiteStoreFuture({
      storeAdminRepo: this.storeAdminRepo,
      siteId: this.siteId,
      storeName: params.name,
    });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('SiteStoresFuture is a navigation future and cannot be resolved directly. Call .list() or .store({ name }).');
  }
}
