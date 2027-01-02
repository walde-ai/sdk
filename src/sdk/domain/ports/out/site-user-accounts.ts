import type { SiteUserAccount, SiteUserAccountChannel, SiteUserLinkCode } from '@/sdk/domain/entities/site-user-account';

import type { SiteUserSelector } from './site-user-pool-repository';

/** Names a user of a pool of the site. */
export interface SiteUserAccountsAddress {
  readonly pool: string;
  readonly user: SiteUserSelector;
}

/**
 * The accounts on WhatsApp and Telegram that are linked to one user of a pool.
 * Every method rejects with a `WaldeSiteUserAccountError` for a refusal.
 */
export interface ISiteUserAccounts {
  createCode(channel: SiteUserAccountChannel): Promise<SiteUserLinkCode>;
  list(): Promise<readonly SiteUserAccount[]>;
  /** @returns the accounts that are left */
  unlink(accountId: string): Promise<readonly SiteUserAccount[]>;
}

/** The way of a task to the accounts of the users of its site. */
export interface ISiteUserAccountsFactory {
  /**
   * @param params with the name of the task whose code runs
   * @throws WaldeUsageError where there is no way to them, such as outside a deployed task
   */
  create(params: SiteUserAccountsAddress & { readonly task: string }): ISiteUserAccounts;
}
