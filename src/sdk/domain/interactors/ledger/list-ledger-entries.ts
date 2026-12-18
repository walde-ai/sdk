import { Result, err, ok } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { LedgerDefinition } from '@/sdk/domain/entities/ledger-definition';
import type { StoreAttributes } from '@/sdk/domain/entities/store-definition';
import {
  invalidRequest,
  validateBookId,
  validateCursor,
  validatePageLimit,
  validateTimestamp,
  type WaldeLedgerEntry,
  type WaldeLedgerEntryPage,
} from '@/sdk/domain/entities/ledger/ledger-entry';
import { dayPartition, entryFromItem, entryItemKey } from '@/sdk/domain/entities/ledger/ledger-items';
import {
  attempt,
  collect,
  mapLimited,
  nowOf,
  requireBook,
  resolveLedgerEngines,
  reversedByOf,
  type LedgerEngines,
  type LedgerOperationDependencies,
} from './ledger-operation';
import { SORT_KEY_CEILING, SORT_KEY_SUCCESSOR } from './list-ledger-lines';

/** The most day partitions one page walks, so a sparse book still answers promptly. */
export const ENTRY_LIST_MAX_DAYS_PER_PAGE = 366;

export interface ListLedgerEntriesInput {
  definition: LedgerDefinition;
  book: string;
  from?: string;
  to?: string;
  limit?: number;
  cursor?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + DAY_MS).toISOString().slice(0, 10);
}

/** The cursor of an entry listing: the day partition and the last sort key read in it (`''` for the day's start). */
function encodeCursor(day: string, sortKey: string): string {
  return `${day}|${sortKey}`;
}

function decodeCursor(cursor: string): { day: string; sortKey: string } {
  const separator = cursor.indexOf('|');
  const day = separator === -1 ? '' : cursor.slice(0, separator);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw invalidRequest('cursor', 'a cursor a previous page returned', cursor);
  }
  return { day, sortKey: cursor.slice(separator + 1) };
}

async function withMetadata(engines: LedgerEngines, book: string, rows: readonly StoreAttributes[]): Promise<Result<WaldeLedgerEntry[], WaldeError>> {
  return collect(await mapLimited(rows, 10, async (row): Promise<Result<WaldeLedgerEntry, WaldeError>> => {
    const id = String(row.id);
    const [entry, reversedBy] = await Promise.all([
      engines.journal.get(entryItemKey(book, id), { consistent: true }),
      reversedByOf(engines.journal, book, row),
    ]);
    if (entry.isErr()) {
      return err(entry.unwrapErr());
    }
    if (reversedBy.isErr()) {
      return err(reversedBy.unwrapErr());
    }
    const metadataJson = entry.value.isSome() && typeof entry.value.value.metadataJson === 'string' ? entry.value.value.metadataJson : '{}';
    return ok(entryFromItem(row, reversedBy.unwrap(), metadataJson));
  }));
}

/**
 * `ListLedgerEntries`: one page of a book's entries in `recordedAt` order
 * between `from` and `to`, walking the book's day buckets from the later of
 * `from` and the book's first post to the earlier of `to` and today.
 * Each day partition is queried strongly; the page's metadata is then
 * loaded with parallel strongly consistent gets of the entry items, so a
 * large metadata object never weighs on the day bucket. A page walks at
 * most 366 days, so it can hold fewer entries than `limit` while
 * `nextCursor` is not `''`.
 */
export class ListLedgerEntries {
  constructor(private readonly dependencies: LedgerOperationDependencies) {}

  async execute(input: ListLedgerEntriesInput): Promise<Result<WaldeLedgerEntryPage, WaldeError>> {
    const { definition } = input;
    const validated = attempt(() => {
      const cursor = validateCursor(input.cursor);
      return {
        book: validateBookId(input.book),
        from: validateTimestamp('from', input.from),
        to: validateTimestamp('to', input.to),
        limit: validatePageLimit(input.limit),
        cursor: cursor === '' ? null : decodeCursor(cursor),
      };
    });
    if (validated.isErr()) {
      return err(validated.unwrapErr());
    }
    const { book, from, to, limit, cursor } = validated.unwrap();
    const resolved = await resolveLedgerEngines(this.dependencies, definition, 'read');
    if (resolved.isErr()) {
      return err(resolved.unwrapErr());
    }
    const engines = resolved.unwrap();
    const bookItem = await requireBook(engines.journal, definition, book);
    if (bookItem.isErr()) {
      return err(bookItem.unwrapErr());
    }
    const firstDay = String(bookItem.value.firstPostedAt ?? '').slice(0, 10);
    const today = nowOf(this.dependencies).toISOString().slice(0, 10);
    const lastDay = to.slice(0, 10) < today ? to.slice(0, 10) : today;
    let day = cursor?.day ?? (from.slice(0, 10) > firstDay ? from.slice(0, 10) : firstDay);
    let after = cursor?.sortKey ?? '';

    const rows: StoreAttributes[] = [];
    let nextCursor = '';
    let walked = 0;
    while (day <= lastDay) {
      if (walked === ENTRY_LIST_MAX_DAYS_PER_PAGE) {
        nextCursor = encodeCursor(day, '');
        break;
      }
      walked += 1;
      const low = after !== '' && after > from ? `${after}${SORT_KEY_SUCCESSOR}` : from;
      const high = `${to}${SORT_KEY_CEILING}`;
      let pageCursor = '';
      let full = false;
      do {
        const page = await engines.journal.query({
          partitionValue: dayPartition(book, day),
          range: { kind: 'between', low, high },
          limit: limit - rows.length + 1,
          ...(pageCursor === '' ? {} : { cursor: pageCursor }),
        });
        if (page.isErr()) {
          return err(page.unwrapErr());
        }
        for (const item of page.value.items) {
          if (rows.length === limit) {
            full = true;
            break;
          }
          rows.push(item);
        }
        pageCursor = page.value.nextCursor;
      } while (!full && pageCursor !== '');
      if (full || (rows.length === limit && pageCursor !== '')) {
        nextCursor = encodeCursor(day, String(rows[rows.length - 1].sk));
        break;
      }
      if (rows.length === limit) {
        nextCursor = day < lastDay ? encodeCursor(nextDay(day), '') : '';
        break;
      }
      day = nextDay(day);
      after = '';
    }
    const entries = await withMetadata(engines, book, rows);
    if (entries.isErr()) {
      return err(entries.unwrapErr());
    }
    return ok({ items: entries.unwrap(), nextCursor });
  }
}
