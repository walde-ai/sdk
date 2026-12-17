import { WaldeUnexpectedError } from '@/sdk/domain/errors';
import {
  ICloudApiDeployTrigger,
  TriggerCloudApiDeployInput,
  TriggeredCloudApiDeploy,
} from '@/sdk/domain/ports/out/cloud-api-deploy-trigger';
import { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';

interface TriggerResponse {
  eventId: string;
}

/** `POST /v1/sites/{id}/trigger-cloud-api-deploy`: the platform answers the deploy's id (`eventId`). */
export class WriterApiCloudApiDeployTriggerRepo implements ICloudApiDeployTrigger {
  constructor(private readonly backend: BackendCommunication) {}

  async trigger(input: TriggerCloudApiDeployInput): Promise<TriggeredCloudApiDeploy> {
    let response: TriggerResponse;
    try {
      response = await this.backend.post<TriggerResponse>(
        `/v1/sites/${input.siteId}/trigger-cloud-api-deploy`,
        { manifestEtag: input.manifestEtag }
      );
    } catch (error) {
      throw new WaldeUnexpectedError('Failed to trigger cloud API deploy', error as Error);
    }
    if (typeof response?.eventId !== 'string' || response.eventId.length === 0) {
      throw new WaldeUnexpectedError(
        'Failed to trigger cloud API deploy',
        new Error('The platform accepted the deploy without answering its id'),
      );
    }
    return { deployId: response.eventId };
  }
}
