import { Result, err, ok } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { LedgerDefinition } from '@/sdk/domain/entities/ledger-definition';
import { validateCursor, validatePageLimit, type WaldeLedgerBookPage } from '@/sdk/domain/entities/ledger/ledger-entry';
import { LEDGER_BOOKS_PARTITION, bookFromItem } from '@/sdk/domain/entities/ledger/ledger-items';
import { attempt, resolveLedgerEngines, type LedgerOperationDependencies } from './ledger-operation';

export interface ListLedgerBooksInput {
  definition: LedgerDefinition;
  limit?: number;
  cursor?: string;
}

/**
 * `ListLedgerBooks`: one page of a ledger's books in id order, read
 * strongly from the journal's `#books` partition. A book appears from its
 * first post. The cursor is the last book id returned.
 */
export class ListLedgerBooks {
  constructor(private readonly dependencies: LedgerOperationDependencies) {}

  async execute(input: ListLedgerBooksInput): Promise<Result<WaldeLedgerBookPage, WaldeError>> {
    const validated = attempt(() => ({ limit: validatePageLimit(input.limit), cursor: validateCursor(input.cursor) }));
    if (validated.isErr()) {
      return err(validated.unwrapErr());
    }
    const { limit, cursor } = validated.unwrap();
    const engines = await resolveLedgerEngines(this.dependencies, input.definition, 'read');
    if (engines.isErr()) {
      return err(engines.unwrapErr());
    }
    const page = await engines.unwrap().journal.query({
      partitionValue: LEDGER_BOOKS_PARTITION,
      ...(cursor === '' ? {} : { range: { kind: 'compare' as const, operator: 'gt' as const, value: cursor } }),
      limit: limit + 1,
    });
    if (page.isErr()) {
      return err(page.unwrapErr());
    }
    const books = page.value.items.map(bookFromItem);
    const items = books.slice(0, limit);
    const more = books.length > limit || page.value.nextCursor !== '';
    return ok({ items, nextCursor: more && items.length > 0 ? items[items.length - 1].id : '' });
  }
}
