import type { DefaultAgentSetting, LinkedAccount, LinkedAccountKey } from '@/sdk/domain/entities/linked-account';

/** Port for the accounts on WhatsApp and Telegram that are linked to the people of the business. */
export interface LinkedAccountsRepository {
  list(): Promise<LinkedAccount[]>;
  /** @returns the account as it is afterwards, as `removeDefaultAgent` does */
  setDefaultAgent(account: LinkedAccountKey, agent: DefaultAgentSetting): Promise<LinkedAccount>;
  removeDefaultAgent(account: LinkedAccountKey): Promise<LinkedAccount>;
}
