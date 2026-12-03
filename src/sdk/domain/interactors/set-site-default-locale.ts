import { Result, ok, err } from '@/std';
import { Site } from '@/sdk/domain/entities';
import { type Locale } from '@/sdk/domain/entities/locale-catalogue';
import { SiteRepository } from '@/sdk/domain/ports/out/site-repository';

/**
 * Declares a site's primary language through the provisioning-free
 * endpoint. Resolves to the updated `Site` (its `defaultLocale` now
 * `some(locale)`); a server rejection resolves to an error carrying the
 * API's message.
 */
export class SetSiteDefaultLocale {
  constructor(private readonly siteRepository: SiteRepository) {}

  async execute(siteId: string, locale: Locale): Promise<Result<Site, string>> {
    try {
      const updatedSite = await this.siteRepository.setDefaultLocale(siteId, locale);
      return ok(updatedSite);
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Unknown error');
    }
  }
}
