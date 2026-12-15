import { Result, err, ok } from '@/std';

import type { DeleteSiteStoreItemRepoInput, StoreAdminRepository } from '@/sdk/domain/ports/out/store-admin-repository';

export class DeleteSiteStoreItem {
  constructor(private readonly storeAdminRepo: StoreAdminRepository) {}

  async execute(input: DeleteSiteStoreItemRepoInput): Promise<Result<void, string>> {
    try {
      await this.storeAdminRepo.delete(input);
      return ok(undefined);
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}
