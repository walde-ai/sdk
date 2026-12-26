import type { SiteAgent, SiteAgentsOffer } from '@/sdk/domain/entities/site-agent';
import type { ISiteAgentsRepository } from '@/sdk/domain/ports/out/site-agents-repository';
import { ApiClient } from '@/sdk/infra/adapters/api-client';

/** The route of a site's agents, over the API client. */
export class HttpSiteAgentsRepository implements ISiteAgentsRepository {
  constructor(private readonly apiClient: ApiClient) {}

  async read(siteId: string): Promise<SiteAgentsOffer> {
    // An older API does not send `hasInbox`.
    const { agents, hasInbox } = await this.apiClient.get<{ readonly agents: readonly SiteAgent[]; readonly hasInbox?: boolean }>(`/v1/sites/${encodeURIComponent(siteId)}/agents`);
    return {
      agents: agents.map(({ description, handle, name, profile, requiredValues }) => ({ profile, name, description, handle, requiredValues: [...requiredValues] })),
      hasInbox: hasInbox === true,
    };
  }
}
