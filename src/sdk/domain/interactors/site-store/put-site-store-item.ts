import { Result, err, ok } from '@/std';

import type { SiteStoreDocument } from '@/sdk/domain/entities/site-store';
import type { PutSiteStoreItemRepoInput, StoreAdminRepository } from '@/sdk/domain/ports/out/store-admin-repository';

export class PutSiteStoreItem {
  constructor(private readonly storeAdminRepo: StoreAdminRepository) {}

  async execute(input: PutSiteStoreItemRepoInput): Promise<Result<SiteStoreDocument, string>> {
    try {
      const stored = await this.storeAdminRepo.put(input);
      return ok(stored);
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}
