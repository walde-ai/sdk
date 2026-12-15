import { Result, err, ok } from '@/std';

import type { SiteStoreSummary } from '@/sdk/domain/entities/site-store';
import type { StoreAdminRepository } from '@/sdk/domain/ports/out/store-admin-repository';

export class ListSiteStores {
  constructor(private readonly storeAdminRepo: StoreAdminRepository) {}

  async execute(siteId: string): Promise<Result<SiteStoreSummary[], string>> {
    try {
      const stores = await this.storeAdminRepo.list(siteId);
      return ok(stores);
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}
