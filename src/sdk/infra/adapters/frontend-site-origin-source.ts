import { Result, ok } from '@/std';
import { WaldeError } from '@/sdk/domain/errors';
import { toSiteOrigin } from '@/sdk/domain/entities/site-origin';
import { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';

/**
 * The site origin a frontend SDK is configured with — the one its factory
 * resolves for the site-origin HTTP client — so that the asset chain
 * addresses renditions without any I/O.
 */
export class FrontendSiteOriginSource implements SiteOriginSource {
  constructor(private readonly siteOrigin: string) {}

  async origin(): Promise<Result<string, WaldeError>> {
    return ok(toSiteOrigin(this.siteOrigin));
  }
}
