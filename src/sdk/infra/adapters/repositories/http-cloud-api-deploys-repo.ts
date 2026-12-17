import type { CloudDeployStatus, CloudDeploySummary } from '@/sdk/domain/entities/cloud-deploy-status';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import type { CloudApiDeploysRepository } from '@/sdk/domain/ports/out/cloud-api-deploys-repository';

import {
  CloudApiDeployWireRow,
  WriterApiCloudApiDeployStatusRepo,
  cloudDeploySummaryFromWire,
  isMissingDeployStatusRoute,
} from './writer-api-cloud-api-deploy-status-repo';

/** The message of a list on a platform without the list route. */
export const CLOUD_DEPLOY_LIST_UNSUPPORTED_MESSAGE = 'This platform version cannot list the deploys of a site.';

/**
 * {@link CloudApiDeploysRepository} over the Walde API. `status` is the
 * push's own read, so the status chain answers `unconfirmed` on a platform
 * without the route exactly as the push does; `list` answers a configuration
 * error there, because an empty list would say the site has no deploys.
 */
export class HttpCloudApiDeploysRepository implements CloudApiDeploysRepository {
  private readonly statusRepo: WriterApiCloudApiDeployStatusRepo;

  constructor(private readonly backend: BackendCommunication) {
    this.statusRepo = new WriterApiCloudApiDeployStatusRepo(backend);
  }

  async list(input: { siteId: string; limit: number }): Promise<CloudDeploySummary[]> {
    let response: { deploys: CloudApiDeployWireRow[] };
    try {
      response = await this.backend.get<{ deploys: CloudApiDeployWireRow[] }>(
        `/v1/sites/${encodeURIComponent(input.siteId)}/cloud-api-deploys?limit=${input.limit}`,
      );
    } catch (error) {
      if (isMissingDeployStatusRoute(error)) {
        throw new WaldeConfigurationError(CLOUD_DEPLOY_LIST_UNSUPPORTED_MESSAGE, { siteId: input.siteId });
      }
      throw error;
    }
    return (response.deploys ?? []).map(cloudDeploySummaryFromWire);
  }

  async status(input: { siteId: string; deployId: string }): Promise<CloudDeployStatus> {
    return await this.statusRepo.read(input);
  }
}
