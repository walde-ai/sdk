import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { Result, err, ok, some } from '@/std';
import type { Option } from '@/std';
import { WaldeLedgerAccessError, WaldeLedgerError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeChartOfAccounts } from '@/sdk/domain/entities/chart-of-accounts';
import { WaldeLedger } from '@/sdk/domain/entities/ledger';
import { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { LedgerDefinitionReader } from '@/sdk/domain/entities/ledger-definition-reader';
import type { StoreAttributes, StoreTable } from '@/sdk/domain/entities/store-definition';
import type {
  IStoreEngineFactory,
  IStoreTransactionEngine,
  StoreTransactionOperation,
  StoreTransactionRead,
} from '@/sdk/domain/ports/out/store-engine';
import type { WaldeLedgerEntryInput } from '@/sdk/domain/entities/ledger/ledger-entry';
import { LocalFileStoreEngineFactory } from '@/sdk/infra/dev/local-file-store-engine-factory';
import { WaldeHandlerCloud } from '@/sdk/infra/futures/walde-handler-cloud';
import type { IUserPoolAdminEngineFactory } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import { PostLedgerEntry } from '../post-ledger-entry';
import { ReadTrialBalance } from '../read-trial-balance';

/**
 * The ledger data plane end to end on the local engine of `walde dev`,
 * over a real temporary directory, and the contention and torn-read paths
 * over engines that misbehave on purpose.
 */

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-ledger-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

class ItalianGaap extends WaldeChartOfAccounts {}

class Sales extends WaldeLedger {
  static readonly chart = ItalianGaap;
}

const noUserPools = (): IUserPoolAdminEngineFactory => {
  throw new Error('no user pools in this test');
};

function localFactory(): IStoreEngineFactory {
  return new LocalFileStoreEngineFactory({ root, definitions: [] });
}

function cloudOf(permissions: unknown[], factory: IStoreEngineFactory = localFactory()): WaldeHandlerCloud {
  return new WaldeHandlerCloud({ grants: WaldeGrantSet.fromPermissions(permissions, 'Billing'), storeEngineFactory: () => factory, userPoolAdminEngineFactory: noUserPools, filesEngineFactory: (): never => null as never, filesTargetSigner: (): never => null as never, logger: (): never => null as never });
}

function unwrap<T>(result: Result<T, WaldeError>): T {
  if (result.isErr()) {
    throw result.unwrapErr();
  }
  return result.unwrap();
}

function reasonOf<T>(result: Result<T, WaldeError>): string {
  expect(result.isErr()).toBe(true);
  const error = result.unwrapErr();
  expect(error).toBeInstanceOf(WaldeLedgerError);
  return (error as WaldeLedgerError).reason;
}

const ACCOUNTS = [
  { code: '1200', name: 'Receivables', type: 'asset', normalBalance: 'debit', currency: 'EUR' },
  { code: '4000', name: 'Revenue', type: 'income', normalBalance: 'credit', currency: 'EUR' },
  { code: '2200', name: 'VAT payable', type: 'liability', normalBalance: 'credit', currency: 'EUR' },
  { code: '1210', name: 'Receivables USD', type: 'asset', normalBalance: 'debit', currency: 'USD' },
] as const;

async function seedChart(factory: IStoreEngineFactory, book = 'acme'): Promise<void> {
  const accounts = cloudOf([ItalianGaap.grant().manage()], factory).chart(ItalianGaap).book(book);
  for (const account of ACCOUNTS) {
    unwrap(await accounts.create({ ...account }).resolve());
  }
}

function invoice(id: string, amount = 122000n): WaldeLedgerEntryInput {
  const net = (amount * 100n) / 122n;
  return {
    id,
    date: '2026-12-17',
    description: `Invoice ${id}`,
    lines: [
      { account: '1200', currency: 'EUR', debit: amount },
      { account: '4000', currency: 'EUR', credit: net },
      { account: '2200', currency: 'EUR', credit: amount - net },
    ],
    metadata: { invoice: id },
  };
}

describe('ledger operations on the local engine', () => {
  it('posts an entry and reads it back through every read', async () => {
    const factory = localFactory();
    await seedChart(factory);
    const ledger = cloudOf([Sales.grant().read().post()], factory).ledger(Sales);
    const book = ledger.book('acme');

    const posted = unwrap(await book.entries().post(invoice('inv-1')).resolve());
    expect(posted.outcome).toBe('posted');
    expect(posted.entry).toMatchObject({ id: 'inv-1', book: 'acme', date: '2026-12-17', reverses: '', reversedBy: '', metadata: { invoice: 'inv-1' } });
    expect(posted.entry.lines.map((line) => line.line)).toEqual([1, 2, 3]);
    expect(fs.existsSync(path.join(root, '.ledger', 'sales-journal'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.ledger', 'sales-balances'))).toBe(true);

    const got = unwrap(await book.entries().get('inv-1').resolve());
    expect(got.isSome()).toBe(true);
    expect(got.isSome() && got.value).toEqual(posted.entry);
    expect(unwrap(await book.entries().get('missing').resolve()).isNone()).toBe(true);

    const receivables = unwrap(await book.balance({ account: '1200' }).resolve());
    expect(receivables).toMatchObject({ account: '1200', currency: 'EUR', type: 'asset', debits: 122000n, credits: 0n, net: 122000n, balance: 122000n });
    const [revenue, vat, untouched] = unwrap(await book.balances({ accounts: ['4000', '2200', '1210'] }).resolve());
    expect(revenue).toMatchObject({ account: '4000', credits: 100000n, net: -100000n, balance: 100000n });
    expect(vat).toMatchObject({ account: '2200', credits: 22000n, balance: 22000n });
    expect(untouched).toMatchObject({ account: '1210', currency: 'USD', debits: 0n, credits: 0n, balance: 0n, updatedAt: '' });
    expect(reasonOf(await book.balance({ account: '9999' }).resolve())).toBe('unknown-account');

    const entries = unwrap(await book.entries().list().resolve());
    expect(entries.items.map((entry) => entry.id)).toEqual(['inv-1']);
    expect(entries.items[0].metadata).toEqual({ invoice: 'inv-1' });
    expect(entries.nextCursor).toBe('');

    const lines = unwrap(await book.lines({ account: '1200' }).resolve());
    expect(lines.items).toHaveLength(1);
    expect(lines.items[0]).toMatchObject({ entryId: 'inv-1', line: 1, debit: 122000n, credit: 0n });

    const trial = unwrap(await book.trialBalance().resolve());
    expect(trial.consistency).toBe('snapshot');
    expect(trial.groups.map((group) => group.type)).toEqual(['asset', 'liability', 'equity', 'income', 'expense']);
    expect(trial.totals).toEqual({ EUR: { debits: 122000n, credits: 122000n } });
    expect(trial.groups[0].rows.map((row) => row.account)).toEqual(['1200']);

    const books = unwrap(await ledger.books().list().resolve());
    expect(books.items.map((entry) => entry.id)).toEqual(['acme']);
    expect(books.nextCursor).toBe('');
  });

  it('answers a repeat with the same payload as duplicate and another as idempotency-conflict', async () => {
    const factory = localFactory();
    await seedChart(factory);
    const entries = cloudOf([Sales.grant().read().post()], factory).ledger(Sales).book('acme').entries();
    const first = unwrap(await entries.post(invoice('inv-1')).resolve());
    const again = unwrap(await entries.post({ ...invoice('inv-1'), metadata: { invoice: 'inv-1' } }).resolve());
    expect(again.outcome).toBe('duplicate');
    expect(again.entry).toEqual(first.entry);
    expect(reasonOf(await entries.post(invoice('inv-1', 244000n)).resolve())).toBe('idempotency-conflict');
    const balance = unwrap(await cloudOf([Sales.grant().read()], factory).ledger(Sales).book('acme').balance({ account: '1200' }).resolve());
    expect(balance.debits).toBe(122000n);
  });

  it('refuses unbalanced, unknown, deactivated and mismatched lines without writing', async () => {
    const factory = localFactory();
    await seedChart(factory);
    const entries = cloudOf([Sales.grant().read().post()], factory).ledger(Sales).book('acme').entries();
    const base = invoice('inv-1');
    expect(reasonOf(await entries.post({ ...base, lines: [base.lines[0], base.lines[1]] }).resolve())).toBe('unbalanced');
    expect(reasonOf(await entries.post({ ...base, lines: [{ ...base.lines[0], account: '9999' }, base.lines[1], base.lines[2]] }).resolve())).toBe('unknown-account');
    expect(reasonOf(await entries.post({ ...base, lines: [{ account: '1200', currency: 'USD', debit: 100n }, { account: '1210', currency: 'USD', credit: 100n }] }).resolve())).toBe('currency-mismatch');
    unwrap(await cloudOf([ItalianGaap.grant().manage()], factory).chart(ItalianGaap).book('acme').account('2200').deactivate().resolve());
    const deactivated = await entries.post(base).resolve();
    expect(reasonOf(deactivated)).toBe('account-deactivated');
    expect(deactivated.unwrapErr().message).toContain('2200');
    const balances = unwrap(await cloudOf([Sales.grant().read()], factory).ledger(Sales).book('acme').balances({ accounts: ['1200', '4000'] }).resolve());
    expect(balances.map((balance) => balance.debits + balance.credits)).toEqual([0n, 0n]);
  });

  it('reverses an entry once, also after its accounts are deactivated', async () => {
    const factory = localFactory();
    await seedChart(factory);
    const book = cloudOf([Sales.grant().read().post()], factory).ledger(Sales).book('acme');
    unwrap(await book.entries().post(invoice('inv-1')).resolve());
    unwrap(await cloudOf([ItalianGaap.grant().manage()], factory).chart(ItalianGaap).book('acme').account('4000').deactivate().resolve());

    const reversal = unwrap(await book.entries().reverse('inv-1', { date: '2026-12-18', description: 'Credit note' }).resolve());
    expect(reversal.outcome).toBe('posted');
    expect(reversal.entry).toMatchObject({ id: 'reversal:inv-1', reverses: 'inv-1', metadata: {} });
    expect(reversal.entry.lines[0]).toMatchObject({ account: '1200', debit: 0n, credit: 122000n });

    expect(unwrap(await book.entries().reverse('inv-1', { date: '2026-12-18', description: 'Credit note' }).resolve()).outcome).toBe('duplicate');
    expect(reasonOf(await book.entries().reverse('inv-1', { date: '2026-12-19' }).resolve())).toBe('already-reversed');
    expect(reasonOf(await book.entries().reverse('reversal:inv-1', { date: '2026-12-19' }).resolve())).toBe('not-reversible');
    expect(reasonOf(await book.entries().reverse('missing', { date: '2026-12-19' }).resolve())).toBe('entry-not-found');

    const original = unwrap(await book.entries().get('inv-1').resolve());
    expect(original.isSome() && original.value.reversedBy).toBe('reversal:inv-1');
    const trial = unwrap(await book.trialBalance().resolve());
    expect(trial.groups.flatMap((group) => group.rows).every((row) => row.net === 0n)).toBe(true);
    expect(trial.totals).toEqual({ EUR: { debits: 244000n, credits: 244000n } });
  });

  it('answers book-not-found for the reads that walk a book never posted', async () => {
    const factory = localFactory();
    await seedChart(factory);
    const book = cloudOf([Sales.grant().read()], factory).ledger(Sales).book('acme');
    expect(reasonOf(await book.trialBalance().resolve())).toBe('book-not-found');
    expect(reasonOf(await book.entries().list().resolve())).toBe('book-not-found');
    expect(reasonOf(await book.lines({ account: '1200' }).resolve())).toBe('book-not-found');
    expect(unwrap(await book.balance({ account: '1200' }).resolve()).balance).toBe(0n);
  });

  it('pages entries and lines in recordedAt order', async () => {
    const factory = localFactory();
    await seedChart(factory);
    const book = cloudOf([Sales.grant().read().post()], factory).ledger(Sales).book('acme');
    for (let index = 1; index <= 5; index += 1) {
      unwrap(await book.entries().post(invoice(`inv-${index}`)).resolve());
    }
    const ids: string[] = [];
    let cursor = '';
    do {
      const page = unwrap(await book.entries().list().limit(2).cursor(cursor).resolve());
      ids.push(...page.items.map((entry) => entry.id));
      cursor = page.nextCursor;
    } while (cursor !== '');
    expect(ids).toEqual(['inv-1', 'inv-2', 'inv-3', 'inv-4', 'inv-5']);

    const lineIds: string[] = [];
    cursor = '';
    do {
      const page = unwrap(await book.lines({ account: '4000' }).limit(3).cursor(cursor).resolve());
      lineIds.push(...page.items.map((line) => line.entryId));
      cursor = page.nextCursor;
    } while (cursor !== '');
    expect(lineIds).toEqual(['inv-1', 'inv-2', 'inv-3', 'inv-4', 'inv-5']);
    expect(unwrap(await book.entries().list().to('2000-01-01T00:00:00.000Z').resolve()).items).toEqual([]);
  });

  it('refuses an operation the handler does not grant with WaldeLedgerAccessError', async () => {
    const factory = localFactory();
    await seedChart(factory);
    const readOnly = cloudOf([Sales.grant().read()], factory).ledger(Sales).book('acme');
    const refused = await readOnly.entries().post(invoice('inv-1')).resolve();
    expect(refused.unwrapErr()).toBeInstanceOf(WaldeLedgerAccessError);
    expect(refused.unwrapErr().message).toContain('Sales.grant().post()');
    const chartOnly = cloudOf([ItalianGaap.grant().read()], factory).ledger(Sales).book('acme');
    expect((await chartOnly.balance({ account: '1200' }).resolve()).unwrapErr()).toBeInstanceOf(WaldeLedgerAccessError);
  });
});

/** Engines that hand every call to the local engines, except what a test replaces. */
class InterposedFactory implements IStoreEngineFactory {
  constructor(
    private readonly inner: IStoreEngineFactory,
    private readonly transactions: (inner: IStoreTransactionEngine) => IStoreTransactionEngine,
  ) {}

  engineOf(table: StoreTable): ReturnType<IStoreEngineFactory['engineOf']> {
    return this.inner.engineOf(table);
  }

  async transactionEngine(): Promise<Result<IStoreTransactionEngine, WaldeError>> {
    const inner = await this.inner.transactionEngine();
    return inner.isErr() ? inner : ok(this.transactions(inner.unwrap()));
  }
}

describe('ledger contention and torn reads', () => {
  it('maps a transaction lost to conflicts eight times to contention', async () => {
    const factory = localFactory();
    await seedChart(factory);
    let attempts = 0;
    const conflicted = new InterposedFactory(factory, (inner) => ({
      transact: async (_operations: readonly StoreTransactionOperation[]) => {
        attempts += 1;
        return ok({ outcome: 'cancelled' as const, reasons: ['conflict' as const] });
      },
      read: (reads: readonly StoreTransactionRead[]) => inner.read(reads),
    }) as unknown as IStoreTransactionEngine);
    const definition = new LedgerDefinitionReader().fromClass(Sales);
    const result = await new PostLedgerEntry({
      engineFactory: conflicted,
      grants: WaldeGrantSet.fromPermissions([Sales.grant().post()], 'Billing'),
      sleep: async () => undefined,
    }).execute({ definition, book: 'acme', entry: invoice('inv-1') });
    expect(reasonOf(result)).toBe('contention');
    expect(result.unwrapErr().message).toContain('Retry with the same id');
    expect(attempts).toBe(8);
  });

  it('re-reads a trial balance whose snapshot is torn, then answers snapshot-unavailable', async () => {
    const factory = localFactory();
    await seedChart(factory);
    unwrap(await cloudOf([Sales.grant().post()], factory).ledger(Sales).book('acme').entries().post(invoice('inv-1')).resolve());
    const definition = new LedgerDefinitionReader().fromClass(Sales);
    let reads = 0;
    const torn = (tornReads: number): InterposedFactory => new InterposedFactory(factory, (inner) => ({
      transact: (operations: readonly StoreTransactionOperation[]) => inner.transact(operations),
      read: async (requests: readonly StoreTransactionRead[]): Promise<Result<Option<StoreAttributes>[], WaldeError>> => {
        reads += 1;
        const real = await inner.read(requests);
        if (real.isErr() || reads > tornReads) {
          return real;
        }
        return ok(real.unwrap().map((item) => (item.isSome() && item.value.sk === '1200' ? some({ ...item.value, debits: '1' }) : item)));
      },
    }) as unknown as IStoreTransactionEngine);
    const grants = WaldeGrantSet.fromPermissions([Sales.grant().read()], 'Billing');

    const recovered = unwrap(await new ReadTrialBalance({ engineFactory: torn(2), grants }).execute({ definition, book: 'acme' }));
    expect(recovered.consistency).toBe('snapshot');
    expect(reads).toBe(3);

    reads = 0;
    const unavailable = await new ReadTrialBalance({ engineFactory: torn(99), grants }).execute({ definition, book: 'acme' });
    expect(reasonOf(unavailable)).toBe('snapshot-unavailable');
    expect(reads).toBe(5);
  });

  it('checks the book before it reads a snapshot', async () => {
    const failing = new InterposedFactory(localFactory(), () => ({
      transact: async () => err(new WaldeLedgerError('not-found', 'boom')),
      read: async () => err(new WaldeLedgerError('not-found', 'boom')),
    }) as unknown as IStoreTransactionEngine);
    const definition = new LedgerDefinitionReader().fromClass(Sales);
    const result = await new ReadTrialBalance({ engineFactory: failing, grants: WaldeGrantSet.fromPermissions([Sales.grant().read()], 'Billing') }).execute({ definition, book: 'acme' });
    expect(reasonOf(result)).toBe('book-not-found');
  });
});
