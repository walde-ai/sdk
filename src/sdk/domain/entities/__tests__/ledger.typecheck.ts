/**
 * Compile-time pins for ledger grants and `this.cloud().ledger(...)`
 * (spec issues/2026-12-17-walde-ledger/spec-03-ledger.md): a method the
 * grants do not cover does not compile, and amounts are `bigint`.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';

import { WaldeApi } from '../api';
import { WaldeChartOfAccounts } from '../chart-of-accounts';
import { WaldeLedger } from '../ledger';
import { WaldeStore } from '../store';
import type {
  WaldeLedgerBookPage,
  WaldeLedgerEntry,
  WaldeLedgerEntryPage,
  WaldeLedgerLinePage,
  WaldeLedgerPostResult,
} from '../ledger/ledger-entry';
import type { WaldeLedgerBalance, WaldeTrialBalance } from '../ledger/signed-balance';

function acceptingSchema<T>(): { safeParse(input: unknown): { success: true; data: T } } {
  return { safeParse: (input): { success: true; data: T } => ({ success: true, data: input as T }) };
}

class ItalianGaap extends WaldeChartOfAccounts {}

class Sales extends WaldeLedger {
  static readonly chart = ItalianGaap;
}

class Purchases extends WaldeLedger {
  static readonly chart = ItalianGaap;
  static readonly terminationProtection = WaldeLedger.TERMINATION_PROTECTION_DISABLED;
}

class LeadsStore extends WaldeStore {}

const INVOICE = {
  id: 'inv-1',
  date: '2026-12-17',
  lines: [
    { account: '1200', currency: 'EUR', debit: 122000n },
    { account: '4000', currency: 'EUR', credit: 122000n },
  ],
  metadata: { invoice: 'inv-1' },
};

// 1. read and post: every method compiles with its exact type.
class PostInvoice extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [Sales.grant().read().post(), Purchases.grant().read()];

  async handler(): Promise<void> {
    const ledger = this.cloud().ledger(Sales);
    const book = ledger.book('acme');
    const posted: Promise<Result<WaldeLedgerPostResult, WaldeError>> = book.entries().post(INVOICE).resolve();
    const reversed: Promise<Result<WaldeLedgerPostResult, WaldeError>> = book.entries().reverse('inv-1', { date: '2026-12-18' }).resolve();
    const got: Promise<Result<Option<WaldeLedgerEntry>, WaldeError>> = book.entries().get('inv-1').resolve();
    const listed: Promise<Result<WaldeLedgerEntryPage, WaldeError>> = book.entries().list().from('2026-12-01T00:00:00.000Z').limit(10).cursor('').resolve();
    const balance: Promise<Result<WaldeLedgerBalance, WaldeError>> = book.balance({ account: '1200' }).resolve();
    const balances: Promise<Result<WaldeLedgerBalance[], WaldeError>> = book.balances({ accounts: ['1200', '4000'] }).resolve();
    const trial: Promise<Result<WaldeTrialBalance, WaldeError>> = book.trialBalance().resolve();
    const lines: Promise<Result<WaldeLedgerLinePage, WaldeError>> = book.lines({ account: '1200' }).to('2026-12-31T23:59:59.999Z').resolve();
    const books: Promise<Result<WaldeLedgerBookPage, WaldeError>> = ledger.books().list().limit(5).resolve();
    void [posted, reversed, got, listed, balance, balances, trial, lines, books];

    // @ts-expect-error -- amounts are bigint, not number.
    void book.entries().post({ ...INVOICE, lines: [{ account: '1200', currency: 'EUR', debit: 100 }] });

    // Purchases is granted read only: reads compile, posts do not.
    const purchases = this.cloud().ledger(Purchases).book('acme');
    void purchases.balance({ account: '1200' }).resolve();
    void purchases.entries().list().resolve();
    // @ts-expect-error -- post needs Purchases.grant().post().
    void purchases.entries().post(INVOICE).resolve();
    // @ts-expect-error -- reverse needs Purchases.grant().post().
    void purchases.entries().reverse('inv-1', { date: '2026-12-18' }).resolve();
  }
}

// 2. post alone: reads do not compile.
class PostOnly extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [Sales.grant().post()];

  async handler(): Promise<void> {
    const book = this.cloud().ledger(Sales).book('acme');
    void book.entries().post(INVOICE).resolve();
    // @ts-expect-error -- balance needs Sales.grant().read().
    void book.balance({ account: '1200' }).resolve();
    // @ts-expect-error -- trialBalance needs Sales.grant().read().
    void book.trialBalance().resolve();
    // @ts-expect-error -- books().list() needs Sales.grant().read().
    void this.cloud().ledger(Sales).books().list().resolve();
  }
}

// 3. No ledger grant: ledger(...) does not compile, a chart grant included.
class ChartOnly extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [ItalianGaap.grant().read(), LeadsStore.grant().read()];

  async handler(): Promise<void> {
    // @ts-expect-error -- Sales is not granted.
    void this.cloud().ledger(Sales);
  }
}

void [PostInvoice, PostOnly, ChartOnly];
