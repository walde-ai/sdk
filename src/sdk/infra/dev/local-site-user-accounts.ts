import { createHash, randomInt } from 'crypto';

import type { AgentChatDefinition } from '@/sdk/domain/entities/agent-definition';
import type { SiteUserAccount, SiteUserAccountChannel, SiteUserLinkCode } from '@/sdk/domain/entities/site-user-account';
import { WaldeConfigurationError, WaldeSiteUserAccountError } from '@/sdk/domain/errors';
import type { ISiteUserAccounts, ISiteUserAccountsFactory, SiteUserAccountsAddress } from '@/sdk/domain/ports/out/site-user-accounts';
import type { SiteUserSelector } from '@/sdk/domain/ports/out/site-user-pool-repository';

import { LocalLinkedAccountsStore } from './local-linked-accounts-store';
import type { LocalUserPoolStore, LocalUserPoolUserRecord } from './local-user-pool-store';

/** The page of `walde dev` that stands for the phone, before the code. */
export const LOCAL_LINK_ROUTE_PREFIX = '/_walde/link/';

/** Those of the platform: without 0, 1, I and O, which are easy to confuse. */
const SIGNS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const SIGNS_IN_GROUP = 5;
const CODE_VALID_MS = 7 * 24 * 60 * 60 * 1_000;

export interface LocalSiteUserAccountsDependencies {
  readonly users: LocalUserPoolStore;
  /** The name of the business whose agent answers the pool, or null when no profile names the pool. */
  readonly businessName: (pool: string) => Promise<string | null>;
  /** The port that `walde dev` serves on. */
  readonly port: number;
  readonly now: () => Date;
}

/**
 * The linked accounts of one user of a local pool. A code opens a page of
 * `walde dev`, which links an account of a phone that does not exist.
 */
export class LocalSiteUserAccounts implements ISiteUserAccounts {
  private readonly links: LocalLinkedAccountsStore;

  constructor(private readonly dependencies: LocalSiteUserAccountsDependencies, private readonly user: SiteUserSelector) {
    this.links = new LocalLinkedAccountsStore(dependencies.users.poolDirectory);
  }

  async createCode(channel: SiteUserAccountChannel): Promise<SiteUserLinkCode> {
    const { businessName, now, port } = this.dependencies;
    const user = await this.findUser();
    if (!isUsable(user)) {
      throw new WaldeSiteUserAccountError('user-not-usable', user.enabled
        ? 'The address of this user is not verified yet. The user confirms it first.'
        : 'This user is disabled. Enable the user first.');
    }
    if (await businessName(this.pool()) === null) {
      throw new WaldeSiteUserAccountError('no-agent', `No agent of this project answers the users of the pool "${this.pool()}". Name the pool in chat.userPools of a profile.`);
    }
    const code = newLinkCode();
    const expiresAt = new Date(now().getTime() + CODE_VALID_MS).toISOString();
    const linked = await this.links.of(user.sub);
    await this.links.save({ ...linked, codes: [...linked.codes.filter((open) => open.channel !== channel), { channel, codeSha256: hashOfLinkCode(code), expiresAt }] });
    return { channel, code, url: `http://localhost:${port}${LOCAL_LINK_ROUTE_PREFIX}${code}`, expiresAt };
  }

  async list(): Promise<readonly SiteUserAccount[]> {
    return (await this.links.of((await this.findUser()).sub)).accounts;
  }

  async unlink(accountId: string): Promise<readonly SiteUserAccount[]> {
    const linked = await this.links.of((await this.findUser()).sub);
    const accounts = linked.accounts.filter(({ id }) => id !== accountId);
    if (accounts.length === linked.accounts.length) {
      throw new WaldeSiteUserAccountError('account-not-found', 'This user has no such account.');
    }
    await this.links.save({ ...linked, accounts });
    return accounts;
  }

  private pool(): string {
    return this.dependencies.users.definition.name;
  }

  private async findUser(): Promise<LocalUserPoolUserRecord> {
    const { users } = this.dependencies;
    const { by, value } = this.user;
    const found = by === 'email' ? await users.findByEmail(value) : await users.findBySub(value);
    if (found.isNone()) {
      throw new WaldeSiteUserAccountError('user-not-found', `The local user pool "${this.pool()}" has no such user.`);
    }
    return found.value;
  }
}

export interface LocalSiteUserAccountsFactoryDependencies extends Omit<LocalSiteUserAccountsDependencies, 'users'> {
  readonly pools: () => readonly LocalUserPoolStore[];
}

/** The linked accounts that the tasks of `walde dev` reach. */
export class LocalSiteUserAccountsFactory implements ISiteUserAccountsFactory {
  constructor(private readonly dependencies: LocalSiteUserAccountsFactoryDependencies) {}

  create({ pool, user }: SiteUserAccountsAddress): ISiteUserAccounts {
    const { pools, ...dependencies } = this.dependencies;
    const users = pools().find(({ definition }) => definition.name === pool);
    if (users === undefined) {
      throw new WaldeConfigurationError(`Local dev server has no user pool "${pool}". Create dev/cloud/src/user-pools/${pool}.ts and restart walde dev.`, { pool });
    }
    return new LocalSiteUserAccounts({ ...dependencies, users }, user);
  }
}

/** The name of the business in the profile whose chat names the pool, or null without one. One profile at most names a pool. */
export function businessNameOfPool(profiles: readonly { readonly chat: AgentChatDefinition | null }[], pool: string): string | null {
  return profiles.find(({ chat }) => chat?.userPools?.includes(pool) === true)?.chat?.businessName ?? null;
}

/** Whether an agent would answer this user now. */
export function isUsable({ attributes, enabled }: LocalUserPoolUserRecord): boolean {
  return enabled && attributes.email_verified === 'true';
}

/** Capital letters make no difference, because a person may type the code. */
export function hashOfLinkCode(code: string): string {
  return createHash('sha256').update(code.toUpperCase()).digest('hex');
}

function newLinkCode(): string {
  const group = (): string => Array.from({ length: SIGNS_IN_GROUP }, () => SIGNS[randomInt(0, SIGNS.length)]).join('');
  return `LINK-${group()}-${group()}`;
}
