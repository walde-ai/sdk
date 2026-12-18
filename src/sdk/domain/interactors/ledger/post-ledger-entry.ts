import { Result, err, ok } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeLedgerError } from '@/sdk/domain/errors';
import type { LedgerDefinition } from '@/sdk/domain/entities/ledger-definition';
import {
  LEDGER_ITEM_SCHEMA_VERSION,
  validateBookId,
  type LedgerAccountFacts,
  type WaldeLedgerPostResult,
} from '@/sdk/domain/entities/ledger/ledger-entry';
import {
  buildPostTransaction,
  checkLinesAgainstAccounts,
  distinctAccounts,
  validateLedgerEntry,
  type BuiltLedgerTransaction,
} from '@/sdk/domain/entities/ledger/build-post-transaction';
import { bookItemKey, entryFromItem } from '@/sdk/domain/entities/ledger/ledger-items';
import {
  attempt,
  collect,
  nowOf,
  readAccountFacts,
  readEntryItem,
  resolveLedgerEngines,
  reversedByOf,
  transactLedger,
  type LedgerEngines,
  type LedgerOperationDependencies,
} from './ledger-operation';

export interface PostLedgerEntryInput {
  definition: LedgerDefinition;
  book: string;
  entry: unknown;
}

/**
 * Answer a transaction cancelled because its entry item existed: the same
 * payload is a `duplicate` answered with the stored entry; another one is
 * `idempotency-conflict` for a post and `already-reversed` for a reversal.
 */
export async function answerExistingEntry(
  engines: LedgerEngines,
  context: { definition: LedgerDefinition; book: string; built: BuiltLedgerTransaction; conflict: 'idempotency-conflict' | 'already-reversed'; originalId?: string },
): Promise<Result<WaldeLedgerPostResult, WaldeError>> {
  const { definition, book, built } = context;
  const id = built.entry.id;
  const stored = await readEntryItem(engines.journal, book, id);
  if (stored.isErr()) {
    return err(stored.unwrapErr());
  }
  if (stored.value.isNone()) {
    return err(new WaldeLedgerError('contention', `entry "${id}" in book "${book}" was taken and released while it was posted; retry with the same id.`, { ledger: definition.name, book, id }));
  }
  const item = stored.value.value;
  if (item.payloadHash === built.payloadHash) {
    const reversedBy = await reversedByOf(engines.journal, book, item);
    if (reversedBy.isErr()) {
      return err(reversedBy.unwrapErr());
    }
    return ok({ outcome: 'duplicate', entry: entryFromItem(item, reversedBy.unwrap()) });
  }
  if (context.conflict === 'already-reversed') {
    const originalId = context.originalId ?? id;
    return err(new WaldeLedgerError('already-reversed', `entry "${originalId}" in book "${book}" was already reversed with other values.`, { ledger: definition.name, book, id: originalId, reversal: id }));
  }
  return err(new WaldeLedgerError('idempotency-conflict', `entry "${id}" in book "${book}" was already posted with a different payload.`, { ledger: definition.name, book, id }));
}

/**
 * `PostLedgerEntry`: post one entry as one transaction. The entry's fields
 * are checked first, so a malformed entry writes nothing. Then the book
 * item is written (idempotent: a book appears from its first post), the
 * core items of the entry's distinct accounts are read strongly for early,
 * precise errors and for their type and normal balance, and
 * `buildPostTransaction` builds the transaction, whose chart checks make
 * the validation atomic with the post.
 *
 * A cancellation is answered by its reasons in order: the entry item
 * existing is a `duplicate` or an `idempotency-conflict`; a failed chart
 * check re-reads that account and answers `unknown-account`,
 * `account-deactivated` or `currency-mismatch`; conflicts are retried and
 * end in `contention`.
 */
export class PostLedgerEntry {
  constructor(private readonly dependencies: LedgerOperationDependencies & { postedBy?: string }) {}

  async execute(input: PostLedgerEntryInput): Promise<Result<WaldeLedgerPostResult, WaldeError>> {
    const { definition } = input;
    const validated = attempt(() => ({ book: validateBookId(input.book, 'invalid-entry'), entry: validateLedgerEntry(input.entry) }));
    if (validated.isErr()) {
      return err(validated.unwrapErr());
    }
    const { book, entry } = validated.unwrap();
    const resolved = await resolveLedgerEngines(this.dependencies, definition, 'post');
    if (resolved.isErr()) {
      return err(resolved.unwrapErr());
    }
    const engines = resolved.unwrap();
    const recordedAt = nowOf(this.dependencies).toISOString();

    const bookItem = await engines.journal.create(bookItemKey(book), { schemaVersion: LEDGER_ITEM_SCHEMA_VERSION, firstPostedAt: recordedAt });
    if (bookItem.isErr()) {
      return err(bookItem.unwrapErr());
    }

    const codes = distinctAccounts(entry.lines);
    const facts = collect(await Promise.all(codes.map((code) => readAccountFacts(engines.chart, book, code))));
    if (facts.isErr()) {
      return err(facts.unwrapErr());
    }
    const accounts: Record<string, LedgerAccountFacts | undefined> = {};
    facts.unwrap().forEach((fact, index) => {
      accounts[codes[index]] = fact.isSome() ? fact.value : undefined;
    });

    const built = await buildPostTransaction({
      tables: definition.tables,
      chart: definition.chart.name,
      book,
      entry: input.entry,
      recordedAt,
      postedBy: this.dependencies.postedBy ?? '',
      accounts,
    });
    if (built.isErr()) {
      return err(built.unwrapErr());
    }
    const transaction = built.unwrap();
    const outcome = await transactLedger(this.dependencies, engines, transaction.operations, { ledger: definition.name, book, id: entry.id });
    if (outcome.isErr()) {
      return err(outcome.unwrapErr());
    }
    const result = outcome.unwrap();
    if (result.outcome === 'committed') {
      return ok({ outcome: 'posted', entry: transaction.entry });
    }
    if (result.reasons.includes('exists')) {
      return await answerExistingEntry(engines, { definition, book, built: transaction, conflict: 'idempotency-conflict' });
    }
    const firstCheck = transaction.operations.length - transaction.accounts.length;
    const failed = result.reasons.findIndex((reason, position) => reason === 'condition-failed' && position >= firstCheck);
    if (failed !== -1) {
      return await this.answerFailedCheck(engines, definition, book, entry.lines, accounts, transaction.accounts[failed - firstCheck]);
    }
    return err(new WaldeLedgerError('contention', `entry "${entry.id}" in book "${book}" was cancelled (${result.reasons.join(', ')}); nothing was written. Retry with the same id.`, { ledger: definition.name, book, id: entry.id, reasons: result.reasons }));
  }

  private async answerFailedCheck(
    engines: LedgerEngines,
    definition: LedgerDefinition,
    book: string,
    lines: Parameters<typeof checkLinesAgainstAccounts>[0],
    accounts: Record<string, LedgerAccountFacts | undefined>,
    code: string,
  ): Promise<Result<WaldeLedgerPostResult, WaldeError>> {
    const reread = await readAccountFacts(engines.chart, book, code);
    if (reread.isErr()) {
      return err(reread.unwrapErr());
    }
    const refreshed = { ...accounts, [code]: reread.value.isSome() ? reread.value.value : undefined };
    const checked = attempt(() => checkLinesAgainstAccounts(lines.filter((line) => line.account === code), refreshed, { book, chart: definition.chart.name }));
    if (checked.isErr()) {
      return err(checked.unwrapErr());
    }
    return err(new WaldeLedgerError('contention', `account ${code} of book "${book}" changed while the entry was posted; nothing was written. Retry with the same id.`, { ledger: definition.name, book, account: code }));
  }
}
