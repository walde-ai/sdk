import type { Me, PersonName } from '@/sdk/domain/entities/me';
import type { MemberAccess } from '@/sdk/domain/entities/member';
import { OwnAccess } from '@/sdk/domain/entities/own-access';
import { isWaldeMeErrorCode, WaldeConfigurationError, WaldeMeError } from '@/sdk/domain/errors';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import type { MeRepository } from '@/sdk/domain/ports/out/me-repository';

import { readIntegrationRefusal } from './integration-refusal';
import { isMissingDeployStatusRoute } from './writer-api-cloud-api-deploy-status-repo';

/** The message of a call on a platform without the routes. */
export const ME_UNSUPPORTED_MESSAGE = 'This platform version has no personal settings.';

const ME_PATH = '/v1/people/me';

/**
 * {@link MeRepository} over the Walde API. A refusal with a known `me/<reason>`
 * becomes a `WaldeMeError`, a platform without the routes a
 * `WaldeConfigurationError`, and every other failure stays as it is.
 */
export class HttpMeRepository implements MeRepository {
  constructor(private readonly backend: BackendCommunication) {}

  async get(): Promise<Me> {
    return personOf(await this.call(() => this.backend.get<Me>(ME_PATH)));
  }

  async setName({ firstName, lastName }: PersonName): Promise<Me> {
    return personOf(await this.call(() => this.backend.post<Me>(`${ME_PATH}/operations`, { op: 'setName', data: { firstName, lastName } })));
  }

  async getAccess(): Promise<OwnAccess> {
    return new OwnAccess(await this.call(() => this.backend.get<{ owner: boolean; access: MemberAccess; allPermissionsApply?: boolean }>(`${ME_PATH}/access`)));
  }

  private async call<T>(request: () => Promise<T>): Promise<T> {
    try {
      return await request();
    } catch (error) {
      if (isMissingDeployStatusRoute(error)) throw new WaldeConfigurationError(ME_UNSUPPORTED_MESSAGE);
      const refusal = readIntegrationRefusal(error, 'me');
      if (refusal === null || !isWaldeMeErrorCode(refusal.details.code)) throw error;
      throw new WaldeMeError(refusal.details.code, refusal.message, { ...refusal.details });
    }
  }
}

function personOf({ email, firstName, lastName }: Me): Me {
  return { email, firstName, lastName };
}
