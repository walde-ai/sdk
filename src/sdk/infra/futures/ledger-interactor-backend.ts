import { Result, err, ok } from '@/std';
import type { Option } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { LedgerDefinition } from '@/sdk/domain/entities/ledger-definition';
import type {
  WaldeLedgerBookPage,
  WaldeLedgerEntry,
  WaldeLedgerEntryPage,
  WaldeLedgerLinePage,
  WaldeLedgerPostResult,
} from '@/sdk/domain/entities/ledger/ledger-entry';
import type { WaldeLedgerBalance, WaldeTrialBalance } from '@/sdk/domain/entities/ledger/signed-balance';
import type { IStoreEngineFactory } from '@/sdk/domain/ports/out/store-engine';
import type { LedgerOperationDependencies } from '@/sdk/domain/interactors/ledger/ledger-operation';
import { PostLedgerEntry } from '@/sdk/domain/interactors/ledger/post-ledger-entry';
import { ReverseLedgerEntry } from '@/sdk/domain/interactors/ledger/reverse-ledger-entry';
import { GetLedgerEntry } from '@/sdk/domain/interactors/ledger/get-ledger-entry';
import { ListLedgerEntries } from '@/sdk/domain/interactors/ledger/list-ledger-entries';
import { ListLedgerBooks } from '@/sdk/domain/interactors/ledger/list-ledger-books';
import { ReadLedgerBalances } from '@/sdk/domain/interactors/ledger/read-ledger-balances';
import { ReadTrialBalance } from '@/sdk/domain/interactors/ledger/read-trial-balance';
import { ListLedgerLines } from '@/sdk/domain/interactors/ledger/list-ledger-lines';
import type { LedgerBackend, LedgerRange } from './ledger-future';

/**
 * What the handler's ledger futures need: the engine factory, read when a
 * future resolves so a factory installed later is honoured, and the
 * handler's validated grant set.
 */
export interface LedgerFutureDependencies {
  engineFactory: () => IStoreEngineFactory;
  grants: WaldeGrantSet;
}

/** The handler's ledger backend: each call runs its interactor over the store engines. */
export class LedgerInteractorBackend implements LedgerBackend {
  constructor(private readonly dependencies: LedgerFutureDependencies, private readonly definition: LedgerDefinition) {}

  get ledgerName(): string {
    return this.definition.name;
  }

  private operationDependencies(): LedgerOperationDependencies {
    return { engineFactory: this.dependencies.engineFactory(), grants: this.dependencies.grants };
  }

  post(book: string, entry: unknown): Promise<Result<WaldeLedgerPostResult, WaldeError>> {
    return new PostLedgerEntry(this.operationDependencies()).execute({ definition: this.definition, book, entry });
  }

  reverse(book: string, id: string, input: unknown): Promise<Result<WaldeLedgerPostResult, WaldeError>> {
    return new ReverseLedgerEntry(this.operationDependencies()).execute({ definition: this.definition, book, id, reverse: input });
  }

  get(book: string, id: string): Promise<Result<Option<WaldeLedgerEntry>, WaldeError>> {
    return new GetLedgerEntry(this.operationDependencies()).execute({ definition: this.definition, book, id });
  }

  listEntries(book: string, range: LedgerRange): Promise<Result<WaldeLedgerEntryPage, WaldeError>> {
    return new ListLedgerEntries(this.operationDependencies()).execute({ definition: this.definition, book, ...range });
  }

  listBooks(page: { limit?: number; cursor?: string }): Promise<Result<WaldeLedgerBookPage, WaldeError>> {
    return new ListLedgerBooks(this.operationDependencies()).execute({ definition: this.definition, ...page });
  }

  async balance(book: string, account: string): Promise<Result<WaldeLedgerBalance, WaldeError>> {
    const read = await this.balances(book, [account]);
    return read.isErr() ? err(read.unwrapErr()) : ok(read.unwrap()[0]);
  }

  balances(book: string, accounts: unknown): Promise<Result<WaldeLedgerBalance[], WaldeError>> {
    return new ReadLedgerBalances(this.operationDependencies()).execute({ definition: this.definition, book, accounts });
  }

  trialBalance(book: string): Promise<Result<WaldeTrialBalance, WaldeError>> {
    return new ReadTrialBalance(this.operationDependencies()).execute({ definition: this.definition, book });
  }

  lines(book: string, account: string, range: LedgerRange): Promise<Result<WaldeLedgerLinePage, WaldeError>> {
    return new ListLedgerLines(this.operationDependencies()).execute({ definition: this.definition, book, account, ...range });
  }
}
