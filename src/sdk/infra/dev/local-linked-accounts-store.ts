import * as fs from 'fs/promises';
import * as path from 'path';

import type { SiteUserAccount, SiteUserAccountChannel } from '@/sdk/domain/entities/site-user-account';

import { isMissing, writeJsonAtomic } from './local-user-pool-store';

const LOCAL_LINKED_ACCOUNTS_API_VERSION = '2026-12-31';

export interface LocalLinkCode {
  readonly channel: SiteUserAccountChannel;
  /** The code itself is kept nowhere, as in the platform. */
  readonly codeSha256: string;
  readonly expiresAt: string;
}

/** What a local pool keeps of the linked accounts of one user, in `linked-accounts/<user id>.json`. */
export interface LocalLinkedAccounts {
  readonly userId: string;
  /** One for each channel at most. */
  readonly codes: readonly LocalLinkCode[];
  /** One for each channel at most. */
  readonly accounts: readonly SiteUserAccount[];
}

/** The linked accounts of a local pool, in files beside its users. */
export class LocalLinkedAccountsStore {
  private readonly directory: string;

  constructor(poolDirectory: string) {
    this.directory = path.join(poolDirectory, 'linked-accounts');
  }

  /** @param userId one that the pool gave, because it names the file */
  async of(userId: string): Promise<LocalLinkedAccounts> {
    try {
      return JSON.parse(await fs.readFile(this.fileOf(userId), 'utf8')) as LocalLinkedAccounts;
    } catch (error) {
      if (isMissing(error)) {
        return { userId, codes: [], accounts: [] };
      }
      throw error;
    }
  }

  async save(linked: LocalLinkedAccounts): Promise<void> {
    await writeJsonAtomic(this.fileOf(linked.userId), { apiVersion: LOCAL_LINKED_ACCOUNTS_API_VERSION, ...linked });
  }

  /** The user who has this code, or null. */
  async withCode(codeSha256: string): Promise<LocalLinkedAccounts | null> {
    for (const userId of await this.userIds()) {
      const linked = await this.of(userId);
      if (linked.codes.some((code) => code.codeSha256 === codeSha256)) {
        return linked;
      }
    }
    return null;
  }

  private async userIds(): Promise<readonly string[]> {
    try {
      return (await fs.readdir(this.directory)).filter((name) => name.endsWith('.json') && !name.startsWith('.')).map((name) => name.slice(0, -'.json'.length));
    } catch (error) {
      if (isMissing(error)) {
        return [];
      }
      throw error;
    }
  }

  private fileOf(userId: string): string {
    return path.join(this.directory, `${userId}.json`);
  }
}
