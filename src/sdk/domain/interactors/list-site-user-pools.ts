import { Result, err, ok } from '@/std';
import type { SiteUserPool } from '@/sdk/domain/entities/site-user-pool';
import { WaldeError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import type { SiteRepository } from '@/sdk/domain/ports/out/site-repository';

/**
 * Reads the deployed user pools of a site through `GET /v1/sites/{id}/user-pools`.
 */
export class ListSiteUserPools {
  constructor(private readonly siteRepo: SiteRepository) {}

  async execute(siteId: string): Promise<Result<SiteUserPool[], WaldeError>> {
    try {
      const pools = await this.siteRepo.listUserPools(siteId);
      return ok(pools);
    } catch (error) {
      if (error instanceof WaldeError) {
        return err(error);
      }
      return err(
        new WaldeUnexpectedError(
          'Failed to list site user pools',
          error instanceof Error ? error : new Error(String(error)),
        ),
      );
    }
  }
}
