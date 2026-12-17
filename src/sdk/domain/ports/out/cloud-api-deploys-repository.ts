import type { CloudDeployStatus, CloudDeploySummary } from '@/sdk/domain/entities/cloud-deploy-status';

/** The reads of a site's cloud code deploys. */
export interface CloudApiDeploysRepository {
  /**
   * The latest deploys of a site, newest first (`GET /v1/sites/{id}/cloud-api-deploys`).
   * A platform without the route throws `WaldeConfigurationError`.
   */
  list(input: { siteId: string; limit: number }): Promise<CloudDeploySummary[]>;
  /**
   * One deploy by its id (`GET /v1/sites/{id}/cloud-api-deploys/{deployId}`).
   * A platform without the route answers the state `unconfirmed`.
   */
  status(input: { siteId: string; deployId: string }): Promise<CloudDeployStatus>;
}
