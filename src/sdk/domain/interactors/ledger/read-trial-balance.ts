import { Result, err, ok } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeLedgerError } from '@/sdk/domain/errors';
import type { LedgerDefinition } from '@/sdk/domain/entities/ledger-definition';
import type { StoreAttributes } from '@/sdk/domain/entities/store-definition';
import { ACCOUNT_TYPES } from '@/sdk/domain/entities/chart/account';
import { validateBookId } from '@/sdk/domain/entities/ledger/ledger-entry';
import { balanceItemKey } from '@/sdk/domain/entities/ledger/ledger-items';
import type { WaldeLedgerBalance, WaldeTrialBalance, WaldeTrialBalanceGroupTotals } from '@/sdk/domain/entities/ledger/signed-balance';
import { attempt, balanceFromItem, requireBook, resolveLedgerEngines, type LedgerEngines, type LedgerOperationDependencies } from './ledger-operation';

/** The most rows one serializable snapshot reads: the `TransactGetItems` limit. */
export const TRIAL_BALANCE_SNAPSHOT_MAX_ROWS = 100;
/** How many reads a trial balance tries before `snapshot-unavailable`. */
export const TRIAL_BALANCE_MAX_READS = 5;

export interface ReadTrialBalanceInput {
  definition: LedgerDefinition;
  book: string;
}

/** Whether every currency's debits equal its credits. */
export function balancesBalance(rows: readonly WaldeLedgerBalance[]): boolean {
  const totals = new Map<string, bigint>();
  for (const row of rows) {
    totals.set(row.currency, (totals.get(row.currency) ?? 0n) + row.debits - row.credits);
  }
  return [...totals.values()].every((difference) => difference === 0n);
}

/** Group rows by type, in the order asset, liability, equity, income, expense, and total them per currency. */
export function trialBalanceOf(rows: readonly WaldeLedgerBalance[], consistency: WaldeTrialBalance['consistency']): WaldeTrialBalance {
  const sorted = [...rows].sort((left, right) => (left.account < right.account ? -1 : left.account > right.account ? 1 : 0));
  const totals: Record<string, { debits: bigint; credits: bigint }> = {};
  for (const row of sorted) {
    const total = totals[row.currency] ?? { debits: 0n, credits: 0n };
    totals[row.currency] = { debits: total.debits + row.debits, credits: total.credits + row.credits };
  }
  const groups = ACCOUNT_TYPES.map((type) => {
    const groupRows = sorted.filter((row) => row.type === type);
    const groupTotals: Record<string, WaldeTrialBalanceGroupTotals> = {};
    for (const row of groupRows) {
      const total = groupTotals[row.currency] ?? { debits: 0n, credits: 0n, net: 0n, balance: 0n };
      groupTotals[row.currency] = { debits: total.debits + row.debits, credits: total.credits + row.credits, net: total.net + row.net, balance: total.balance + row.balance };
    }
    return Object.freeze({ type, rows: Object.freeze(groupRows), totals: Object.freeze(groupTotals) });
  });
  return Object.freeze({ groups: Object.freeze(groups), totals: Object.freeze(totals), consistency });
}

async function queryAll(engines: LedgerEngines, book: string): Promise<Result<StoreAttributes[], WaldeError>> {
  const items: StoreAttributes[] = [];
  let cursor = '';
  do {
    const page = await engines.balances.query({ partitionValue: book, ...(cursor === '' ? {} : { cursor }) });
    if (page.isErr()) {
      return err(page.unwrapErr());
    }
    items.push(...page.value.items);
    cursor = page.value.nextCursor;
  } while (cursor !== '');
  return ok(items);
}

/**
 * `ReadTrialBalance`: every posted account of a book with its balance,
 * grouped by type. The book's balance partition is queried strongly; a
 * query is only read-committed against transactions, so a post in flight
 * can be half in it. With at most 100 rows, those keys are re-read through
 * one `TransactGetItems`, a serializable snapshot (`snapshot`). With more
 * rows the queried rows are accepted once every currency balances
 * (`balanced-reread`). A read that does not balance — an account first
 * posted during it — is repeated, up to five reads, then
 * `snapshot-unavailable`.
 */
export class ReadTrialBalance {
  constructor(private readonly dependencies: LedgerOperationDependencies) {}

  async execute(input: ReadTrialBalanceInput): Promise<Result<WaldeTrialBalance, WaldeError>> {
    const { definition } = input;
    const validated = attempt(() => validateBookId(input.book));
    if (validated.isErr()) {
      return err(validated.unwrapErr());
    }
    const book = validated.unwrap();
    const resolved = await resolveLedgerEngines(this.dependencies, definition, 'read');
    if (resolved.isErr()) {
      return err(resolved.unwrapErr());
    }
    const engines = resolved.unwrap();
    const bookItem = await requireBook(engines.journal, definition, book);
    if (bookItem.isErr()) {
      return err(bookItem.unwrapErr());
    }

    for (let read = 0; read < TRIAL_BALANCE_MAX_READS; read += 1) {
      const queried = await queryAll(engines, book);
      if (queried.isErr()) {
        return err(queried.unwrapErr());
      }
      const accounts = queried.value.map((item) => String(item.sk));
      if (accounts.length <= TRIAL_BALANCE_SNAPSHOT_MAX_ROWS) {
        const snapshot = await engines.transactions.read(accounts.map((account) => ({ table: definition.balancesTable, key: balanceItemKey(book, account) })));
        if (snapshot.isErr()) {
          return err(snapshot.unwrapErr());
        }
        const rows = snapshot.value.flatMap((item, index) => (item.isSome() ? [balanceFromItem(accounts[index], item.value)] : []));
        if (balancesBalance(rows)) {
          return ok(trialBalanceOf(rows, 'snapshot'));
        }
      } else {
        const rows = queried.value.map((item) => balanceFromItem(String(item.sk), item));
        if (balancesBalance(rows)) {
          return ok(trialBalanceOf(rows, 'balanced-reread'));
        }
      }
    }
    return err(new WaldeLedgerError(
      'snapshot-unavailable',
      `the trial balance of book "${book}" did not balance in ${TRIAL_BALANCE_MAX_READS} reads while posts were in flight; retry.`,
      { ledger: definition.name, book, reads: TRIAL_BALANCE_MAX_READS },
    ));
  }
}
