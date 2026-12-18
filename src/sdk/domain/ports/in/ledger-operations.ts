import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type {
  WaldeLedgerBookPage,
  WaldeLedgerEntry,
  WaldeLedgerEntryInput,
  WaldeLedgerEntryPage,
  WaldeLedgerLinePage,
  WaldeLedgerPostResult,
  WaldeLedgerReverseInput,
} from '@/sdk/domain/entities/ledger/ledger-entry';
import type { WaldeLedgerBalance, WaldeTrialBalance } from '@/sdk/domain/entities/ledger/signed-balance';

/** A terminal ledger operation: resolve it to run it. */
export interface WaldeLedgerResolvable<T> {
  resolve(): Promise<Result<T, WaldeError>>;
}

/** A page of a listing, bounded by `limit` (1 to 100, default 50) and resumed by `cursor` (`''` for the first page). */
export interface WaldeLedgerPageOperation<T> extends WaldeLedgerResolvable<T> {
  limit(limit: number): WaldeLedgerPageOperation<T>;
  cursor(cursor: string): WaldeLedgerPageOperation<T>;
}

/** A listing in `recordedAt` order, bounded by `from` and `to` (ISO timestamps, inclusive). */
export interface WaldeLedgerRangeOperation<T> extends WaldeLedgerResolvable<T> {
  from(from: string): WaldeLedgerRangeOperation<T>;
  to(to: string): WaldeLedgerRangeOperation<T>;
  limit(limit: number): WaldeLedgerRangeOperation<T>;
  cursor(cursor: string): WaldeLedgerRangeOperation<T>;
}

/** The entries of one book, `book(id).entries()`. */
export interface WaldeLedgerEntriesOperations {
  post(entry: WaldeLedgerEntryInput): WaldeLedgerResolvable<WaldeLedgerPostResult>;
  reverse(id: string, input: WaldeLedgerReverseInput): WaldeLedgerResolvable<WaldeLedgerPostResult>;
  get(id: string): WaldeLedgerResolvable<Option<WaldeLedgerEntry>>;
  list(): WaldeLedgerRangeOperation<WaldeLedgerEntryPage>;
}

/** The operations of one book of a ledger, `book(id)`. */
export interface WaldeLedgerBookOperations {
  entries(): WaldeLedgerEntriesOperations;
  balance(input: { readonly account: string }): WaldeLedgerResolvable<WaldeLedgerBalance>;
  balances(input: { readonly accounts: readonly string[] }): WaldeLedgerResolvable<WaldeLedgerBalance[]>;
  trialBalance(): WaldeLedgerResolvable<WaldeTrialBalance>;
  lines(input: { readonly account: string }): WaldeLedgerRangeOperation<WaldeLedgerLinePage>;
}

/** The books of a ledger, `books()`. */
export interface WaldeLedgerBooksOperations {
  list(): WaldeLedgerPageOperation<WaldeLedgerBookPage>;
}

/** The operations of a ledger, `this.cloud().ledger(Ledger)`: reach a book, or list the books. */
export interface WaldeLedgerOperations {
  book(id: string): WaldeLedgerBookOperations;
  books(): WaldeLedgerBooksOperations;
}
