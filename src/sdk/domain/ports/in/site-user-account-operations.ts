import type { SiteUserAccount, SiteUserAccountChannel, SiteUserLinkCode } from '@/sdk/domain/entities/site-user-account';

import type { WaldeUserPoolResolvable } from './user-pool-operations';

/** `linkedAccounts()` of a pool user: the accounts on WhatsApp and Telegram from which the user talks with the agent of the site. */
export interface SiteUserAccountOperations {
  /** Makes a code with which the user links an account. It replaces an earlier code for the same channel. */
  createCode(params: { readonly channel: SiteUserAccountChannel }): WaldeUserPoolResolvable<SiteUserLinkCode>;
  /** The accounts whose messages reach the agent now. */
  list(): WaldeUserPoolResolvable<readonly SiteUserAccount[]>;
  /**
   * Ends the link of an account.
   *
   * @returns the accounts that are left
   */
  unlink(account: Pick<SiteUserAccount, 'id'>): WaldeUserPoolResolvable<readonly SiteUserAccount[]>;
}
