import { Future, Result } from '@/std';

import type { SiteStorePage } from '@/sdk/domain/entities/site-store';
import { WaldeValidationError } from '@/sdk/domain/errors';
import { ScanSiteStore } from '@/sdk/domain/interactors/site-store/scan-site-store';
import type { StoreAdminRepository } from '@/sdk/domain/ports/out/store-admin-repository';

const DEFAULT_SCAN_LIMIT = 50;
const MIN_SCAN_LIMIT = 1;
const MAX_SCAN_LIMIT = 100;

export interface SiteStoreScanFutureParams {
  readonly storeAdminRepo: StoreAdminRepository;
  readonly siteId: string;
  readonly storeName: string;
  readonly limit?: number;
  readonly cursor?: string;
  readonly search?: string;
}

export class SiteStoreScanFuture extends Future<SiteStorePage, never> {
  private readonly storeAdminRepo: StoreAdminRepository;
  private readonly siteId: string;
  private readonly storeName: string;
  private readonly scanLimit: number;
  private readonly scanCursor: string;
  private readonly scanSearch: string;

  constructor(params: SiteStoreScanFutureParams) {
    super({ parent: undefined as never });
    this.storeAdminRepo = params.storeAdminRepo;
    this.siteId = params.siteId;
    this.storeName = params.storeName;
    this.scanLimit = params.limit ?? DEFAULT_SCAN_LIMIT;
    this.scanCursor = params.cursor ?? '';
    this.scanSearch = params.search ?? '';
  }

  limit(n: number): SiteStoreScanFuture {
    if (typeof n !== 'number' || !Number.isInteger(n) || n < MIN_SCAN_LIMIT || n > MAX_SCAN_LIMIT) {
      throw new WaldeValidationError(
        `Store "${this.storeName}" scan limit must be an integer from ${MIN_SCAN_LIMIT} to ${MAX_SCAN_LIMIT}.`,
        { storeName: this.storeName, limit: n },
      );
    }
    return new SiteStoreScanFuture({
      storeAdminRepo: this.storeAdminRepo,
      siteId: this.siteId,
      storeName: this.storeName,
      limit: n,
      cursor: this.scanCursor,
      search: this.scanSearch,
    });
  }

  cursor(c: string): SiteStoreScanFuture {
    if (typeof c !== 'string') {
      throw new WaldeValidationError(
        `Store "${this.storeName}" scan cursor must be a string.`,
        { storeName: this.storeName },
      );
    }
    return new SiteStoreScanFuture({
      storeAdminRepo: this.storeAdminRepo,
      siteId: this.siteId,
      storeName: this.storeName,
      limit: this.scanLimit,
      cursor: c,
      search: this.scanSearch,
    });
  }

  search(text: string): SiteStoreScanFuture {
    if (typeof text !== 'string') {
      throw new WaldeValidationError(
        `Store "${this.storeName}" scan search must be a string.`,
        { storeName: this.storeName },
      );
    }
    return new SiteStoreScanFuture({
      storeAdminRepo: this.storeAdminRepo,
      siteId: this.siteId,
      storeName: this.storeName,
      limit: this.scanLimit,
      cursor: this.scanCursor,
      search: text,
    });
  }

  async resolve(): Promise<Result<SiteStorePage, string>> {
    return await new ScanSiteStore(this.storeAdminRepo).execute({
      siteId: this.siteId,
      storeName: this.storeName,
      limit: this.scanLimit,
      cursor: this.scanCursor,
      search: this.scanSearch,
    });
  }
}
