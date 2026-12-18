import { Result, err } from '@/std';
import type { Option } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { LedgerDefinition } from '@/sdk/domain/entities/ledger-definition';
import { validateBookId, validateEntryIdForRead, type WaldeLedgerEntry } from '@/sdk/domain/entities/ledger/ledger-entry';
import { attempt, readEntry, resolveLedgerEngines, type LedgerOperationDependencies } from './ledger-operation';

export interface GetLedgerEntryInput {
  definition: LedgerDefinition;
  book: string;
  id: string;
}

/** `GetLedgerEntry`: one entry, read strongly with its `reversedBy`; `none` when the book has no such entry. */
export class GetLedgerEntry {
  constructor(private readonly dependencies: LedgerOperationDependencies) {}

  async execute(input: GetLedgerEntryInput): Promise<Result<Option<WaldeLedgerEntry>, WaldeError>> {
    const validated = attempt(() => ({ book: validateBookId(input.book), id: validateEntryIdForRead(input.id) }));
    if (validated.isErr()) {
      return err(validated.unwrapErr());
    }
    const engines = await resolveLedgerEngines(this.dependencies, input.definition, 'read');
    if (engines.isErr()) {
      return err(engines.unwrapErr());
    }
    return await readEntry(engines.unwrap().journal, validated.value.book, validated.value.id);
  }
}
