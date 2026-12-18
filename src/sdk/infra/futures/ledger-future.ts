import { Future, Result, err } from '@/std';
import type { Option } from '@/std';
import { WaldeValidationError, toWaldeError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type {
  WaldeLedgerBookPage,
  WaldeLedgerEntry,
  WaldeLedgerEntryPage,
  WaldeLedgerLinePage,
  WaldeLedgerPostResult,
} from '@/sdk/domain/entities/ledger/ledger-entry';
import type { WaldeLedgerBalance, WaldeTrialBalance } from '@/sdk/domain/entities/ledger/signed-balance';

/** The bounds of a ranged listing as the futures collect them. */
export interface LedgerRange {
  readonly from?: string;
  readonly to?: string;
  readonly limit?: number;
  readonly cursor?: string;
}

/**
 * What the ledger futures run against: in a handler the ledger interactors
 * over the store engines, in the admin clients the ledger admin API. Both
 * answer the same results and the same `WaldeLedgerError` reasons.
 */
export interface LedgerBackend {
  readonly ledgerName: string;
  post(book: string, entry: unknown): Promise<Result<WaldeLedgerPostResult, WaldeError>>;
  reverse(book: string, id: string, input: unknown): Promise<Result<WaldeLedgerPostResult, WaldeError>>;
  get(book: string, id: string): Promise<Result<Option<WaldeLedgerEntry>, WaldeError>>;
  listEntries(book: string, range: LedgerRange): Promise<Result<WaldeLedgerEntryPage, WaldeError>>;
  listBooks(page: { limit?: number; cursor?: string }): Promise<Result<WaldeLedgerBookPage, WaldeError>>;
  balance(book: string, account: string): Promise<Result<WaldeLedgerBalance, WaldeError>>;
  balances(book: string, accounts: unknown): Promise<Result<WaldeLedgerBalance[], WaldeError>>;
  trialBalance(book: string): Promise<Result<WaldeTrialBalance, WaldeError>>;
  lines(book: string, account: string, range: LedgerRange): Promise<Result<WaldeLedgerLinePage, WaldeError>>;
}

/** A terminal ledger future: resolves by running one backend call. */
export class LedgerOperationFuture<T> extends Future<T, undefined> {
  constructor(private readonly run: () => Promise<Result<T, WaldeError>>) {
    super({ parent: undefined });
  }

  async resolve(): Promise<Result<T, WaldeError>> {
    try {
      return await this.run();
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/** A ranged listing: immutable, `from`, `to`, `limit` and `cursor` each return a new future. */
export class LedgerRangeFuture<T> extends Future<T, undefined> {
  constructor(
    private readonly run: (range: LedgerRange) => Promise<Result<T, WaldeError>>,
    private readonly range: LedgerRange = {},
  ) {
    super({ parent: undefined });
  }

  from(from: string): LedgerRangeFuture<T> {
    return new LedgerRangeFuture(this.run, { ...this.range, from });
  }

  to(to: string): LedgerRangeFuture<T> {
    return new LedgerRangeFuture(this.run, { ...this.range, to });
  }

  limit(limit: number): LedgerRangeFuture<T> {
    return new LedgerRangeFuture(this.run, { ...this.range, limit });
  }

  cursor(cursor: string): LedgerRangeFuture<T> {
    return new LedgerRangeFuture(this.run, { ...this.range, cursor });
  }

  async resolve(): Promise<Result<T, WaldeError>> {
    try {
      return await this.run(this.range);
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/** A paged listing without a range: `limit` and `cursor`. */
export class LedgerPageFuture<T> extends Future<T, undefined> {
  constructor(
    private readonly run: (page: { limit?: number; cursor?: string }) => Promise<Result<T, WaldeError>>,
    private readonly page: { limit?: number; cursor?: string } = {},
  ) {
    super({ parent: undefined });
  }

  limit(limit: number): LedgerPageFuture<T> {
    return new LedgerPageFuture(this.run, { ...this.page, limit });
  }

  cursor(cursor: string): LedgerPageFuture<T> {
    return new LedgerPageFuture(this.run, { ...this.page, cursor });
  }

  async resolve(): Promise<Result<T, WaldeError>> {
    try {
      return await this.run(this.page);
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/** `book(id).entries()`: post, reverse, get and list the book's entries. */
export class LedgerEntriesFuture extends Future<never, undefined> {
  constructor(private readonly backend: LedgerBackend, private readonly book: string) {
    super({ parent: undefined });
  }

  post(entry: unknown): LedgerOperationFuture<WaldeLedgerPostResult> {
    return new LedgerOperationFuture(() => this.backend.post(this.book, entry));
  }

  reverse(id: string, input: unknown): LedgerOperationFuture<WaldeLedgerPostResult> {
    return new LedgerOperationFuture(() => this.backend.reverse(this.book, id, input));
  }

  get(id: string): LedgerOperationFuture<Option<WaldeLedgerEntry>> {
    return new LedgerOperationFuture(() => this.backend.get(this.book, id));
  }

  list(): LedgerRangeFuture<WaldeLedgerEntryPage> {
    return new LedgerRangeFuture((range) => this.backend.listEntries(this.book, range));
  }

  async resolve(): Promise<Result<never, WaldeValidationError>> {
    return err(new WaldeValidationError(
      `The entries of book "${this.book}" of ledger "${this.backend.ledgerName}" are reached through one of their operations: call .post(entry), .reverse(id, { date }), .get(id) or .list() and resolve the future that returns.`,
      { ledger: this.backend.ledgerName },
    ));
  }
}

/** `ledger(Ledger).book(id)`: the entries, balances, trial balance and lines of one book. */
export class LedgerBookFuture extends Future<never, undefined> {
  constructor(protected readonly backend: LedgerBackend, protected readonly book: string) {
    super({ parent: undefined });
  }

  entries(): LedgerEntriesFuture {
    return new LedgerEntriesFuture(this.backend, this.book);
  }

  balance(input: { readonly account: string }): LedgerOperationFuture<WaldeLedgerBalance> {
    return new LedgerOperationFuture(() => this.backend.balance(this.book, input?.account));
  }

  balances(input: { readonly accounts: readonly string[] }): LedgerOperationFuture<WaldeLedgerBalance[]> {
    return new LedgerOperationFuture(() => this.backend.balances(this.book, input?.accounts));
  }

  trialBalance(): LedgerOperationFuture<WaldeTrialBalance> {
    return new LedgerOperationFuture(() => this.backend.trialBalance(this.book));
  }

  lines(input: { readonly account: string }): LedgerRangeFuture<WaldeLedgerLinePage> {
    return new LedgerRangeFuture((range) => this.backend.lines(this.book, input?.account, range));
  }

  async resolve(): Promise<Result<never, WaldeValidationError>> {
    return err(new WaldeValidationError(
      `Book "${this.book}" of ledger "${this.backend.ledgerName}" is reached through one of its operations: call .entries(), .balance({ account }), .balances({ accounts }), .trialBalance() or .lines({ account }) and resolve the future that returns.`,
      { ledger: this.backend.ledgerName },
    ));
  }
}

/** `ledger(Ledger).books()`: the ledger's books. */
export class LedgerBooksFuture {
  constructor(private readonly backend: LedgerBackend) {}

  list(): LedgerPageFuture<WaldeLedgerBookPage> {
    return new LedgerPageFuture((page) => this.backend.listBooks(page));
  }
}

/** Navigation future returned by `this.cloud().ledger(Ledger)`: reach a book, or list the books. */
export class LedgerFuture extends Future<never, undefined> {
  constructor(protected readonly backend: LedgerBackend) {
    super({ parent: undefined });
  }

  book(id: string): LedgerBookFuture {
    return new LedgerBookFuture(this.backend, id);
  }

  books(): LedgerBooksFuture {
    return new LedgerBooksFuture(this.backend);
  }

  async resolve(): Promise<Result<never, WaldeValidationError>> {
    return err(new WaldeValidationError(
      `Ledger "${this.backend.ledgerName}" is reached through a book: call .book(id) and one of its operations, or .books().list().`,
      { ledger: this.backend.ledgerName },
    ));
  }
}
