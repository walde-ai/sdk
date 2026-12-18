import { Result, err, ok } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeLedgerError } from '@/sdk/domain/errors';
import type { LedgerDefinition } from '@/sdk/domain/entities/ledger-definition';
import { validateBookId, validateEntryIdForRead, type WaldeLedgerPostResult } from '@/sdk/domain/entities/ledger/ledger-entry';
import { buildReversal } from '@/sdk/domain/entities/ledger/build-post-transaction';
import { attempt, nowOf, readEntry, resolveLedgerEngines, transactLedger, type LedgerOperationDependencies } from './ledger-operation';
import { answerExistingEntry } from './post-ledger-entry';

export interface ReverseLedgerEntryInput {
  definition: LedgerDefinition;
  book: string;
  id: string;
  reverse: unknown;
}

/**
 * `ReverseLedgerEntry`: post the reversal of an entry. The original is read
 * strongly: a missing one is `entry-not-found`, a reversal is
 * `not-reversible`. `buildReversal` flips every line and derives the id
 * `reversal:<id>`, whose entry item's create makes a reversal happen at
 * most once: a repeat with the same `date` and `description` is a
 * `duplicate`, with others `already-reversed`. No chart check runs, so an
 * entry stays reversible after its accounts are deactivated.
 */
export class ReverseLedgerEntry {
  constructor(private readonly dependencies: LedgerOperationDependencies & { postedBy?: string }) {}

  async execute(input: ReverseLedgerEntryInput): Promise<Result<WaldeLedgerPostResult, WaldeError>> {
    const { definition } = input;
    const validated = attempt(() => ({ book: validateBookId(input.book, 'invalid-entry'), id: validateEntryIdForRead(input.id) }));
    if (validated.isErr()) {
      return err(validated.unwrapErr());
    }
    const { book, id } = validated.unwrap();
    const resolved = await resolveLedgerEngines(this.dependencies, definition, 'post');
    if (resolved.isErr()) {
      return err(resolved.unwrapErr());
    }
    const engines = resolved.unwrap();
    const original = await readEntry(engines.journal, book, id);
    if (original.isErr()) {
      return err(original.unwrapErr());
    }
    if (original.value.isNone()) {
      return err(new WaldeLedgerError('entry-not-found', `No entry "${id}" in book "${book}".`, { ledger: definition.name, book, id }));
    }
    const built = await buildReversal({
      tables: definition.tables,
      book,
      original: original.value.value,
      reverse: input.reverse,
      recordedAt: nowOf(this.dependencies).toISOString(),
      postedBy: this.dependencies.postedBy ?? '',
    });
    if (built.isErr()) {
      return err(built.unwrapErr());
    }
    const transaction = built.unwrap();
    const outcome = await transactLedger(this.dependencies, engines, transaction.operations, { ledger: definition.name, book, id: transaction.entry.id });
    if (outcome.isErr()) {
      return err(outcome.unwrapErr());
    }
    const result = outcome.unwrap();
    if (result.outcome === 'committed') {
      return ok({ outcome: 'posted', entry: transaction.entry });
    }
    if (result.reasons.includes('exists')) {
      return await answerExistingEntry(engines, { definition, book, built: transaction, conflict: 'already-reversed', originalId: id });
    }
    return err(new WaldeLedgerError('contention', `the reversal of entry "${id}" in book "${book}" was cancelled (${result.reasons.join(', ')}); nothing was written. Retry.`, { ledger: definition.name, book, id, reasons: result.reasons }));
  }
}
