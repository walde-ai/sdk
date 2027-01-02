import type { DefaultAgentSetting, LinkedAccount, LinkedAccountKey } from '@/sdk/domain/entities/linked-account';
import { isWaldeLinkedAccountErrorReason, WaldeConfigurationError, WaldeLinkedAccountError } from '@/sdk/domain/errors';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import type { LinkedAccountsRepository } from '@/sdk/domain/ports/out/linked-accounts-repository';

import { readIntegrationRefusal } from './integration-refusal';
import { isMissingDeployStatusRoute } from './writer-api-cloud-api-deploy-status-repo';

/** The message of a call on a platform without the routes. */
export const LINKED_ACCOUNTS_UNSUPPORTED_MESSAGE = 'This platform version has no linked accounts.';

/**
 * {@link LinkedAccountsRepository} over the Walde API. A refusal with a known
 * `linked-account/<reason>` becomes a `WaldeLinkedAccountError`, a platform
 * without the routes a `WaldeConfigurationError`, and every other failure
 * stays as it is.
 */
export class HttpLinkedAccountsRepository implements LinkedAccountsRepository {
  constructor(private readonly backend: BackendCommunication) {}

  async list(): Promise<LinkedAccount[]> {
    const { linkedAccounts } = await answered(() => this.backend.get<{ linkedAccounts: LinkedAccount[] }>('/v1/people/linked-accounts'));
    return linkedAccounts;
  }

  async setDefaultAgent({ accountId, channel }: LinkedAccountKey, { policy, profile, projectId }: DefaultAgentSetting): Promise<LinkedAccount> {
    return await this.operate('setDefaultAgent', { channel, accountId, projectId, profile, policy });
  }

  async removeDefaultAgent({ accountId, channel }: LinkedAccountKey): Promise<LinkedAccount> {
    return await this.operate('removeDefaultAgent', { channel, accountId });
  }

  private async operate(op: string, data: LinkedAccountKey & Partial<DefaultAgentSetting>): Promise<LinkedAccount> {
    return (await answered(() => this.backend.post<{ linkedAccount: LinkedAccount }>('/v1/people/linked-account-operations', { op, data }))).linkedAccount;
  }
}

async function answered<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (isMissingDeployStatusRoute(error)) throw new WaldeConfigurationError(LINKED_ACCOUNTS_UNSUPPORTED_MESSAGE);
    const refusal = readIntegrationRefusal(error, 'linked-account');
    if (refusal === null || !isWaldeLinkedAccountErrorReason(refusal.reason)) throw error;
    throw new WaldeLinkedAccountError(refusal.reason, refusal.message, { ...refusal.details });
  }
}
