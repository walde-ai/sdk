import { Result, err, none, ok, some } from '@/std';
import type { Option } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeLedgerAccessError, WaldeLedgerError, WaldeStoreContentionError } from '@/sdk/domain/errors';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { WaldeLedgerCapability } from '@/sdk/domain/entities/grant/ledger-grant';
import type { LedgerDefinition } from '@/sdk/domain/entities/ledger-definition';
import type { StoreAttributes } from '@/sdk/domain/entities/store-definition';
import type { WaldeAccountStatus, WaldeAccountType, WaldeNormalBalance } from '@/sdk/domain/entities/chart/account';
import type { LedgerAccountFacts, WaldeLedgerEntry } from '@/sdk/domain/entities/ledger/ledger-entry';
import { bookItemKey, chartAccountKey, entryFromItem, entryItemKey, toBigInt } from '@/sdk/domain/entities/ledger/ledger-items';
import { reversalIdOf } from '@/sdk/domain/entities/ledger/build-post-transaction';
import { signedBalance, type WaldeLedgerBalance } from '@/sdk/domain/entities/ledger/signed-balance';
import type { IStoreEngine, IStoreEngineFactory, IStoreTransactionEngine, StoreTransactionOperation } from '@/sdk/domain/ports/out/store-engine';
import { transactStoreOperationsWithRetry, type StoreTransactionRetryDependencies } from '@/sdk/domain/interactors/store/run-store-transaction';
import type { StoreTransactionOutcome } from '@/sdk/domain/ports/in/store-operations';

/**
 * What every ledger operation receives: the engine factory (a ledger has
 * no engine of its own, its tables go through the store engines), the
 * handler's grant set, the retry seams of a post, and a clock.
 */
export interface LedgerOperationDependencies extends StoreTransactionRetryDependencies {
  engineFactory: IStoreEngineFactory;
  grants: WaldeGrantSet;
  /** The current time; `new Date()` by default, injectable for tests. */
  now?: () => Date;
}

export function nowOf(dependencies: LedgerOperationDependencies): Date {
  return (dependencies.now ?? ((): Date => new Date()))();
}

/** The engines of one ledger's operation: its journal, its balances, its chart, and the transaction engine. */
export interface LedgerEngines {
  journal: IStoreEngine;
  balances: IStoreEngine;
  chart: IStoreEngine;
  transactions: IStoreTransactionEngine;
}

/**
 * The runtime access guard of the ledger data plane: the handler must grant
 * the operation's capability on that exact ledger class. A `post` grant
 * covers the chart checks of a post, so no chart grant is needed.
 */
export function guardLedgerAccess(definition: LedgerDefinition, capability: WaldeLedgerCapability, grants: WaldeGrantSet): WaldeLedgerAccessError | null {
  if (grants.covers(definition.ledgerClass, capability)) {
    return null;
  }
  return new WaldeLedgerAccessError(
    `The Cloud API handler ${grants.handlerName} does not grant ${capability} on the ledger "${definition.name}". Add ${definition.ledgerClass.name}.grant().${capability}() to its readonly permissions.`,
    {
      handler: grants.handlerName,
      ledger: definition.name,
      ledgerClass: definition.ledgerClass.name,
      capability,
      grantedCapabilities: [...grants.capabilitiesOf(definition.ledgerClass)],
    },
  );
}

/** Guard, then resolve the engines of the ledger's three tables and the transaction engine. */
export async function resolveLedgerEngines(
  dependencies: LedgerOperationDependencies,
  definition: LedgerDefinition,
  capability: WaldeLedgerCapability,
): Promise<Result<LedgerEngines, WaldeError>> {
  const refused = guardLedgerAccess(definition, capability, dependencies.grants);
  if (refused !== null) {
    return err(refused);
  }
  const factory = dependencies.engineFactory;
  const journal = await factory.engineOf(definition.journalTable);
  if (journal.isErr()) {
    return err(journal.unwrapErr());
  }
  const balances = await factory.engineOf(definition.balancesTable);
  if (balances.isErr()) {
    return err(balances.unwrapErr());
  }
  const chart = await factory.engineOf(definition.chartTable);
  if (chart.isErr()) {
    return err(chart.unwrapErr());
  }
  const transactions = await factory.transactionEngine();
  if (transactions.isErr()) {
    return err(transactions.unwrapErr());
  }
  return ok({ journal: journal.unwrap(), balances: balances.unwrap(), chart: chart.unwrap(), transactions: transactions.unwrap() });
}

/** Run a step that throws `WaldeLedgerError` on a broken rule, answering the error instead. */
export function attempt<T>(step: () => T): Result<T, WaldeError> {
  try {
    return ok(step());
  } catch (error) {
    if (error instanceof WaldeLedgerError) {
      return err(error);
    }
    throw error;
  }
}

/** Run a list of steps with at most `concurrency` in flight, answering their results in order. */
export async function mapLimited<T, R>(items: readonly T[], concurrency: number, step: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await step(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

/** The first error of a list of results, or the values. */
export function collect<T>(results: readonly Result<T, WaldeError>[]): Result<T[], WaldeError> {
  const values: T[] = [];
  for (const result of results) {
    if (result.isErr()) {
      return err(result.unwrapErr());
    }
    values.push(result.unwrap());
  }
  return ok(values);
}

/**
 * Run a ledger transaction with the store transaction budget (8 attempts,
 * full jitter from 25 ms, capped at 1 s); losing every attempt to
 * concurrent posts resolves to `contention`, which the caller can retry
 * with the same `id`.
 */
export async function transactLedger(
  dependencies: LedgerOperationDependencies,
  engines: LedgerEngines,
  operations: readonly StoreTransactionOperation[],
  context: { ledger: string; book: string; id: string },
): Promise<Result<StoreTransactionOutcome, WaldeError>> {
  const outcome = await transactStoreOperationsWithRetry(engines.transactions, operations, dependencies);
  if (outcome.isErr()) {
    const error = outcome.unwrapErr();
    if (error instanceof WaldeStoreContentionError) {
      return err(new WaldeLedgerError(
        'contention',
        `entry "${context.id}" in book "${context.book}" lost to concurrent posts on the same accounts ${String((error.details as Record<string, unknown> | undefined)?.attempts ?? 8)} times; nothing was written. Retry with the same id.`,
        { ledger: context.ledger, book: context.book, id: context.id },
      ));
    }
    return err(error);
  }
  return ok(outcome.unwrap());
}

/** The raw entry item of an id, read strongly. */
export async function readEntryItem(journal: IStoreEngine, book: string, id: string): Promise<Result<Option<StoreAttributes>, WaldeError>> {
  return await journal.get(entryItemKey(book, id), { consistent: true });
}

/**
 * The reversal of an entry, if any: `reversal:<id>` when a strongly
 * consistent get of that entry item finds it, `''` otherwise and for a
 * reversal, which is never reversed.
 */
export async function reversedByOf(journal: IStoreEngine, book: string, item: StoreAttributes): Promise<Result<string, WaldeError>> {
  if (typeof item.reverses === 'string' && item.reverses !== '') {
    return ok('');
  }
  const reversalId = reversalIdOf(String(item.id));
  const reversal = await journal.get(entryItemKey(book, reversalId), { consistent: true });
  if (reversal.isErr()) {
    return err(reversal.unwrapErr());
  }
  return ok(reversal.value.isNone() ? '' : reversalId);
}

/** Read an entry strongly, with its `reversedBy`. */
export async function readEntry(journal: IStoreEngine, book: string, id: string): Promise<Result<Option<WaldeLedgerEntry>, WaldeError>> {
  const item = await readEntryItem(journal, book, id);
  if (item.isErr()) {
    return err(item.unwrapErr());
  }
  if (item.value.isNone()) {
    return ok(none());
  }
  const reversedBy = await reversedByOf(journal, book, item.value.value);
  if (reversedBy.isErr()) {
    return err(reversedBy.unwrapErr());
  }
  return ok(some(entryFromItem(item.value.value, reversedBy.unwrap())));
}

/** An account's facts from the chart's core item, read strongly; `none` when the chart has no such account for the book. */
export async function readAccountFacts(chart: IStoreEngine, book: string, code: string): Promise<Result<Option<LedgerAccountFacts>, WaldeError>> {
  const core = await chart.get(chartAccountKey(book, code), { consistent: true });
  if (core.isErr()) {
    return err(core.unwrapErr());
  }
  if (core.value.isNone()) {
    return ok(none());
  }
  const item = core.value.value;
  return ok(some(Object.freeze({
    type: item.type as WaldeAccountType,
    normalBalance: item.normalBalance as WaldeNormalBalance,
    currency: String(item.currency),
    status: item.status as WaldeAccountStatus,
  })));
}

/** `book-not-found` unless the book's item exists: the reads that walk a book's history need a book that was posted. */
export async function requireBook(journal: IStoreEngine, definition: LedgerDefinition, book: string): Promise<Result<StoreAttributes, WaldeError>> {
  const item = await journal.get(bookItemKey(book), { consistent: true });
  if (item.isErr()) {
    return err(item.unwrapErr());
  }
  if (item.value.isNone()) {
    return err(new WaldeLedgerError('book-not-found', `No book "${book}" in ledger "${definition.name}".`, { ledger: definition.name, book }));
  }
  return ok(item.value.value);
}

/** A balance item as the balance every read answers. */
export function balanceFromItem(account: string, item: StoreAttributes): WaldeLedgerBalance {
  const normalBalance = item.normalBalance as WaldeNormalBalance;
  const net = toBigInt(item.net);
  return Object.freeze({
    account,
    currency: String(item.currency ?? ''),
    type: item.type as WaldeAccountType,
    normalBalance,
    debits: toBigInt(item.debits),
    credits: toBigInt(item.credits),
    net,
    balance: signedBalance(net, normalBalance),
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : '',
  });
}

/** The zero balance of an account of the chart that was never posted. */
export function zeroBalance(account: string, facts: LedgerAccountFacts): WaldeLedgerBalance {
  return Object.freeze({
    account,
    currency: facts.currency,
    type: facts.type,
    normalBalance: facts.normalBalance,
    debits: 0n,
    credits: 0n,
    net: 0n,
    balance: 0n,
    updatedAt: '',
  });
}

/** The `unknown-account` refusal of a read. */
export function unknownAccount(definition: LedgerDefinition, book: string, code: string): WaldeLedgerError {
  return new WaldeLedgerError(
    'unknown-account',
    `No account "${code}" in book "${book}" of chart "${definition.chart.name}".`,
    { ledger: definition.name, chart: definition.chart.name, book, account: code },
  );
}
