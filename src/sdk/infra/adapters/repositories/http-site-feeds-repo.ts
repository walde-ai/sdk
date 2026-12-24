import type { SiteFeed } from '@/sdk/domain/entities/site-feed';
import type { ISiteFeedsRepository } from '@/sdk/domain/ports/out/site-feeds-repository';
import { ApiClient } from '@/sdk/infra/adapters/api-client';

/** The admin route of a site's feeds, over the API client. */
export class HttpSiteFeedsRepository implements ISiteFeedsRepository {
  constructor(private readonly apiClient: ApiClient) {}

  async list(siteId: string): Promise<SiteFeed[]> {
    const data = await this.apiClient.get<SiteFeed[]>(`/v1/sites/${encodeURIComponent(siteId)}/feeds`);
    return data
      .map((feed): SiteFeed => ({
        name: feed.name,
        mode: feed.mode,
        pools: [...feed.pools],
        parameters: feed.parameters,
        authorize: feed.authorize,
      }))
      .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  }
}
