import type { SiteAgentsOffer } from '@/sdk/domain/entities/site-agent';

/** The agents of a site that offer a chat, `GET /v1/sites/{id}/agents`. A failure throws an `Error` whose message is the API's `metadata.error`. */
export interface ISiteAgentsRepository {
  read(siteId: string): Promise<SiteAgentsOffer>;
}
