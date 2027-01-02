import { err, Future, ok, type Result } from '@/std';

import type { DefaultAgentSetting, LinkedAccount, LinkedAccountKey } from '@/sdk/domain/entities/linked-account';
import { type WaldeError, WaldeUsageError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { LinkedAccountsRepository } from '@/sdk/domain/ports/out/linked-accounts-repository';

export interface LinkedAccountsFutureParams {
  readonly linkedAccountsRepo: LinkedAccountsRepository;
}

/** One request on the linked accounts, run by `resolve()`. A refusal resolves to `err(WaldeLinkedAccountError)`. */
export class LinkedAccountOperationFuture<T> extends Future<T, never> {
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

/** `admin.linkedAccounts()`: navigation to the accounts on WhatsApp and Telegram that are linked to the people of the business. */
export class LinkedAccountsFuture extends Future<never, never> {
  constructor(private readonly params: LinkedAccountsFutureParams) {
    super({ parent: undefined as never });
  }

  /** The accounts by address and channel, each with who gets its messages (`GET /v1/people/linked-accounts`). */
  list(): LinkedAccountOperationFuture<LinkedAccount[]> {
    return new LinkedAccountOperationFuture(() => this.params.linkedAccountsRepo.list());
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('LinkedAccountsFuture is a navigation future and cannot be resolved directly. Call .list().');
  }
}

/** `admin.linkedAccount({ channel, accountId })`: navigation to one linked account. */
export class LinkedAccountFuture extends Future<never, never> {
  constructor(private readonly params: LinkedAccountsFutureParams & { readonly account: LinkedAccountKey }) {
    super({ parent: undefined as never });
  }

  /**
   * Gives the account a default agent, which gets every message that is for
   * nobody else. The account does not reach Walde any more, with either policy.
   *
   * @returns the account as it is afterwards
   */
  setDefaultAgent(agent: DefaultAgentSetting): LinkedAccountOperationFuture<LinkedAccount> {
    return new LinkedAccountOperationFuture(() => this.params.linkedAccountsRepo.setDefaultAgent(this.params.account, agent));
  }

  /**
   * Gives the account back to Walde.
   *
   * @returns the account as it is afterwards
   */
  removeDefaultAgent(): LinkedAccountOperationFuture<LinkedAccount> {
    return new LinkedAccountOperationFuture(() => this.params.linkedAccountsRepo.removeDefaultAgent(this.params.account));
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('LinkedAccountFuture is a navigation future and cannot be resolved directly. Call .setDefaultAgent(...) or .removeDefaultAgent().');
  }
}
