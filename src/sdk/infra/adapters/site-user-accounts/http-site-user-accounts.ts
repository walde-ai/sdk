import { SITE_USER_ACCOUNT_CHANNELS, type SiteUserAccount, type SiteUserAccountChannel, type SiteUserLinkCode } from '@/sdk/domain/entities/site-user-account';
import { WaldeSystemError } from '@/sdk/domain/errors';
import type { ISiteUserAccounts, SiteUserAccountsAddress } from '@/sdk/domain/ports/out/site-user-accounts';

/** The version of the request. The platform keeps reading every version that a published SDK writes. */
export const SITE_USER_ACCOUNTS_API_VERSION = '2026-12-31';

export type SiteUserAccountsRequest = SiteUserAccountsAddress & { readonly apiVersion: typeof SITE_USER_ACCOUNTS_API_VERSION } & (
  | { readonly op: 'create-code'; readonly channel: SiteUserAccountChannel }
  | { readonly op: 'list-accounts' }
  | { readonly op: 'unlink-account'; readonly accountId: string }
);

/** Sends a request on one of the two routes, and answers the `payload`. */
export type SendSiteUserAccountsRequest = (request: SiteUserAccountsRequest) => Promise<unknown>;

/** The linked accounts of a pool user over the platform. A task and a person send the same request on routes of their own. */
export class HttpSiteUserAccounts implements ISiteUserAccounts {
  constructor(private readonly send: SendSiteUserAccountsRequest, private readonly address: SiteUserAccountsAddress) {}

  async createCode(channel: SiteUserAccountChannel): Promise<SiteUserLinkCode> {
    const { code } = membersOf(await this.send({ ...this.common(), op: 'create-code', channel }));
    return { channel: channelIn(code), code: textIn(code, 'code'), url: textIn(code, 'url'), expiresAt: textIn(code, 'expiresAt') };
  }

  async list(): Promise<readonly SiteUserAccount[]> {
    return accountsIn(await this.send({ ...this.common(), op: 'list-accounts' }));
  }

  async unlink(accountId: string): Promise<readonly SiteUserAccount[]> {
    return accountsIn(await this.send({ ...this.common(), op: 'unlink-account', accountId }));
  }

  private common(): SiteUserAccountsAddress & { readonly apiVersion: typeof SITE_USER_ACCOUNTS_API_VERSION } {
    const { pool, user: { by, value } } = this.address;
    return { apiVersion: SITE_USER_ACCOUNTS_API_VERSION, pool, user: { by, value } };
  }
}

function accountsIn(payload: unknown): readonly SiteUserAccount[] {
  const { accounts } = membersOf(payload);
  if (!Array.isArray(accounts)) {
    throw unreadable();
  }
  return accounts.map((account: unknown) => ({
    id: textIn(account, 'id'),
    channel: channelIn(account),
    linkedAt: textIn(account, 'linkedAt'),
    lastMessageAt: textIn(account, 'lastMessageAt'),
  }));
}

function channelIn(value: unknown): SiteUserAccountChannel {
  const channel = SITE_USER_ACCOUNT_CHANNELS.find((each) => each === membersOf(value).channel);
  if (channel === undefined) {
    throw unreadable();
  }
  return channel;
}

function textIn(value: unknown, name: string): string {
  const text = membersOf(value)[name];
  if (typeof text !== 'string') {
    throw unreadable();
  }
  return text;
}

function membersOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** It does not repeat the answer, which can hold a code. */
function unreadable(): WaldeSystemError {
  return new WaldeSystemError('Walde answered the call on the linked accounts in a form that this version of the SDK cannot read.', undefined);
}
