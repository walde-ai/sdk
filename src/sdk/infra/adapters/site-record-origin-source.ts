import { Result, err, ok } from '@/std';
import { WaldeConfigurationError, WaldeError, toWaldeError } from '@/sdk/domain/errors';
import { toSiteOrigin } from '@/sdk/domain/entities/site-origin';
import { SiteRepository } from '@/sdk/domain/ports/out/site-repository';
import { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';

/**
 * The site origin learned from the site record, one read per call. It is the
 * source behind both the admin `assets()` and the admin asset chain's preview
 * resolves. A site without a served origin answers a
 * `WaldeConfigurationError`; a read that fails answers its error.
 */
export class SiteRecordOriginSource implements SiteOriginSource {
  constructor(
    private readonly sitesRepo: SiteRepository,
    private readonly siteId: string
  ) {}

  async origin(): Promise<Result<string, WaldeError>> {
    try {
      const site = await this.sitesRepo.get(this.siteId);
      if (!site.url.isSome()) {
        return err(new WaldeConfigurationError(`Site '${this.siteId}' has no served origin yet`));
      }
      return ok(toSiteOrigin(site.url.value));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
