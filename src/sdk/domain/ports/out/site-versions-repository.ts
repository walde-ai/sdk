import type { WaldeCasePage } from '@/sdk/domain/entities/case/walde-case-page';
import type { SiteVersion, SiteVersionBlockParams, SiteVersionListParams, SiteVersionRef } from '@/sdk/domain/entities/case/site-version';

/** The versions of the tasks and the agents of a site. */
export interface SiteVersionsRepository {
  list(siteId: string, params: SiteVersionListParams): Promise<WaldeCasePage<SiteVersion>>;
  block(siteId: string, params: SiteVersionBlockParams): Promise<SiteVersion>;
  unblock(siteId: string, version: SiteVersionRef): Promise<SiteVersion>;
}
