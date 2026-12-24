import type { SiteFeed } from '@/sdk/domain/entities/site-feed';

/** The admin route of a site's feeds, `GET /v1/sites/{id}/feeds`. A failure throws an `Error` whose message is the API's `metadata.error`. */
export interface ISiteFeedsRepository {
  /** The feeds of the site, sorted by name. */
  list(siteId: string): Promise<SiteFeed[]>;
}
