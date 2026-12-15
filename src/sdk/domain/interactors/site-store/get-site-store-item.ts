import { Option, Result, err, ok } from '@/std';

import type { SiteStoreDocument } from '@/sdk/domain/entities/site-store';
import type { GetSiteStoreItemRepoInput, StoreAdminRepository } from '@/sdk/domain/ports/out/store-admin-repository';

export class GetSiteStoreItem {
  constructor(private readonly storeAdminRepo: StoreAdminRepository) {}

  async execute(input: GetSiteStoreItemRepoInput): Promise<Result<Option<SiteStoreDocument>, string>> {
    try {
      const found = await this.storeAdminRepo.get(input);
      return ok(found);
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}
