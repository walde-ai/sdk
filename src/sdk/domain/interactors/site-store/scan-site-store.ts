import { Result, err, ok } from '@/std';

import type { SiteStorePage } from '@/sdk/domain/entities/site-store';
import type { ScanSiteStoreRepoInput, StoreAdminRepository } from '@/sdk/domain/ports/out/store-admin-repository';

export class ScanSiteStore {
  constructor(private readonly storeAdminRepo: StoreAdminRepository) {}

  async execute(input: ScanSiteStoreRepoInput): Promise<Result<SiteStorePage, string>> {
    try {
      const page = await this.storeAdminRepo.scan(input);
      return ok(page);
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}
