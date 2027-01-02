import { Future, type Result, err, ok } from '@/std';
import {
  checkSiteUserAccountChannel,
  checkSiteUserAccountId,
  type SiteUserAccount,
  type SiteUserAccountChannel,
  type SiteUserLinkCode,
} from '@/sdk/domain/entities/site-user-account';
import { toWaldeError, type WaldeError, WaldeUsageError } from '@/sdk/domain/errors';
import type { SiteUserAccountOperations } from '@/sdk/domain/ports/in/site-user-account-operations';
import type { ISiteUserAccounts } from '@/sdk/domain/ports/out/site-user-accounts';

/** One call on the linked accounts of a pool user, which runs each time it is resolved. A refusal resolves to `err(WaldeSiteUserAccountError)`. */
export class SiteUserAccountOperationFuture<T> extends Future<T, never> {
  constructor(private readonly run: () => Promise<T>) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<T, WaldeError>> {
    try {
      return ok(await this.run());
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/**
 * `user(...).linkedAccounts()` in cloud code, in the admin SDK, and on a local
 * pool: the accounts on WhatsApp and Telegram of one user.
 */
export class SiteUserAccountsFuture extends Future<never, never> implements SiteUserAccountOperations {
  /** @param open runs when an operation resolves, so its refusal is a result too */
  constructor(private readonly open: () => ISiteUserAccounts | Promise<ISiteUserAccounts>) {
    super({ parent: undefined as never });
  }

  createCode({ channel }: { readonly channel: SiteUserAccountChannel }): SiteUserAccountOperationFuture<SiteUserLinkCode> {
    return new SiteUserAccountOperationFuture(async () => {
      checkSiteUserAccountChannel(channel);
      return await (await this.open()).createCode(channel);
    });
  }

  list(): SiteUserAccountOperationFuture<readonly SiteUserAccount[]> {
    return new SiteUserAccountOperationFuture(async () => await (await this.open()).list());
  }

  /** @returns the accounts that are left */
  unlink({ id }: Pick<SiteUserAccount, 'id'>): SiteUserAccountOperationFuture<readonly SiteUserAccount[]> {
    return new SiteUserAccountOperationFuture(async () => {
      checkSiteUserAccountId(id);
      return await (await this.open()).unlink(id);
    });
  }

  async resolve(): Promise<Result<never, WaldeError>> {
    return err(new WaldeUsageError('linkedAccounts() is reached through .createCode({ channel }), .list() or .unlink({ id }).'));
  }
}
