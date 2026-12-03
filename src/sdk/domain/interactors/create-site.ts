import { Result, ok, err, none, some, type Option } from '@/std';
import { Site, SiteState } from '@/sdk/domain/entities';
import { type Locale } from '@/sdk/domain/entities/locale-catalogue';
import { SiteRepository } from '@/sdk/domain/ports/out/site-repository';

export class CreateSite {
  constructor(private readonly siteRepository: SiteRepository) {}

  /**
   * Creates a site. `defaultLocale` is optional so existing callers compile
   * unchanged: omitted, the site is created without a declared language.
   */
  async execute(name: string, region: string, defaultLocale?: Locale): Promise<Result<Site, string>> {
    try {
      const defaultLocaleOption: Option<Locale> = defaultLocale !== undefined ? some(defaultLocale) : none();
      const newSite = new Site('', name, SiteState.UPDATE_REQUESTED, region, none(), [], null, defaultLocaleOption);
      const savedSite = await this.siteRepository.save(newSite);
      return ok(savedSite);
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Unknown error');
    }
  }
}
