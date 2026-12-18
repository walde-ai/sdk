import { Result, err, ok } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { LedgerDefinition } from '@/sdk/domain/entities/ledger-definition';
import {
  validateAccountCode,
  validateBookId,
  validateCursor,
  validatePageLimit,
  validateTimestamp,
  type WaldeLedgerLinePage,
} from '@/sdk/domain/entities/ledger/ledger-entry';
import { linePartition, lineRecordFromItem } from '@/sdk/domain/entities/ledger/ledger-items';
import { attempt, requireBook, resolveLedgerEngines, type LedgerOperationDependencies } from './ledger-operation';

export interface ListLedgerLinesInput {
  definition: LedgerDefinition;
  book: string;
  account: string;
  from?: string;
  to?: string;
  limit?: number;
  cursor?: string;
}

/** The largest string after every sort key starting with a given prefix. */
export const SORT_KEY_CEILING = '￿';
/** The smallest string after a given sort key. */
export const SORT_KEY_SUCCESSOR = '\u0001';

/**
 * `ListLedgerLines`: one page of an account's lines in a book, in
 * `recordedAt` order between `from` and `to`, read strongly from the
 * account's line partition. `date` orders nothing. The cursor is the last
 * line's sort key.
 */
export class ListLedgerLines {
  constructor(private readonly dependencies: LedgerOperationDependencies) {}

  async execute(input: ListLedgerLinesInput): Promise<Result<WaldeLedgerLinePage, WaldeError>> {
    const { definition } = input;
    const validated = attempt(() => ({
      book: validateBookId(input.book),
      account: validateAccountCode(input.account),
      from: validateTimestamp('from', input.from),
      to: validateTimestamp('to', input.to),
      limit: validatePageLimit(input.limit),
      cursor: validateCursor(input.cursor),
    }));
    if (validated.isErr()) {
      return err(validated.unwrapErr());
    }
    const { book, account, from, to, limit, cursor } = validated.unwrap();
    const resolved = await resolveLedgerEngines(this.dependencies, definition, 'read');
    if (resolved.isErr()) {
      return err(resolved.unwrapErr());
    }
    const engines = resolved.unwrap();
    const bookItem = await requireBook(engines.journal, definition, book);
    if (bookItem.isErr()) {
      return err(bookItem.unwrapErr());
    }
    const low = cursor !== '' && cursor > from ? `${cursor}${SORT_KEY_SUCCESSOR}` : from;
    const high = `${to}${SORT_KEY_CEILING}`;
    if (low > high) {
      return ok({ items: [], nextCursor: '' });
    }
    const page = await engines.journal.query({ partitionValue: linePartition(book, account), range: { kind: 'between', low, high }, limit: limit + 1 });
    if (page.isErr()) {
      return err(page.unwrapErr());
    }
    const items = page.value.items.slice(0, limit);
    const more = page.value.items.length > limit || page.value.nextCursor !== '';
    return ok({
      items: items.map(lineRecordFromItem),
      nextCursor: more && items.length > 0 ? String(items[items.length - 1].sk) : '',
    });
  }
}
