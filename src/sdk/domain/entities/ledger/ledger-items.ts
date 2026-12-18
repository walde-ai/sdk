import type { StoreAttributes, StoreKey } from '../store-definition';
import { accountSortKey } from '../chart/account';
import type { WaldeLedgerEntry, WaldeLedgerLine, WaldeLedgerLineRecord, WaldeLedgerBook } from './ledger-entry';
import { isPlainObject } from './ledger-entry';

/**
 * The item layout of a ledger's two tables. The journal holds four kinds of
 * items, each under its own partition prefix, and the balances table one
 * item per posted account of each book.
 */
export const LEDGER_BOOKS_PARTITION = '#books';
export const LEDGER_ENTRY_SORT_KEY = '#';

function key(pk: string, sk: string): StoreKey {
  return { name: 'pk', value: pk, sort: { name: 'sk', value: sk } };
}

/** The book item: `#books` / `<book>`, written by a book's first post. */
export function bookItemKey(book: string): StoreKey {
  return key(LEDGER_BOOKS_PARTITION, book);
}

/** The entry item: `B#<book>#E#<id>` / `#`, the entry with its metadata. */
export function entryItemKey(book: string, id: string): StoreKey {
  return key(`B#${book}#E#${id}`, LEDGER_ENTRY_SORT_KEY);
}

/** The partition of one UTC day of a book's entries. */
export function dayPartition(book: string, day: string): string {
  return `B#${book}#D#${day}`;
}

/** The day-bucket row: `B#<book>#D#<day of recordedAt>` / `<recordedAt>#<id>`. */
export function dayRowKey(book: string, recordedAt: string, id: string): StoreKey {
  return key(dayPartition(book, recordedAt.slice(0, 10)), `${recordedAt}#${id}`);
}

/** The partition of one account's lines in a book. */
export function linePartition(book: string, account: string): string {
  return `B#${book}#L#${account}`;
}

/** The line item: `B#<book>#L#<account>` / `<recordedAt>#<id>#<line, two digits>`. */
export function lineItemKey(book: string, account: string, recordedAt: string, id: string, line: number): StoreKey {
  return key(linePartition(book, account), `${recordedAt}#${id}#${String(line).padStart(2, '0')}`);
}

/** The balance item: `<book>` / `<account>`. */
export function balanceItemKey(book: string, account: string): StoreKey {
  return key(book, account);
}

/** The chart's core item of an account, which a post checks. */
export function chartAccountKey(book: string, code: string): StoreKey {
  return key(book, accountSortKey(code));
}

/** A stored Number as a bigint, whatever form the engine read it in. */
export function toBigInt(value: unknown): bigint {
  if (typeof value === 'bigint') {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return BigInt(Math.trunc(value));
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value)) {
    return BigInt(value);
  }
  return 0n;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function linesOf(value: unknown): WaldeLedgerLine[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((raw, index): WaldeLedgerLine => {
    const line = isPlainObject(raw) ? raw : {};
    return Object.freeze({
      line: typeof line.line === 'number' ? line.line : Number(toBigInt(line.line)) || index + 1,
      account: text(line.account),
      currency: text(line.currency),
      debit: toBigInt(line.debit),
      credit: toBigInt(line.credit),
      memo: text(line.memo),
    });
  });
}

function parseMetadata(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string') {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return isPlainObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Read an entry item, or a day-bucket row with the metadata loaded beside
 * it, into the entry every read answers; `reversedBy` is derived by the
 * caller from the reversal item.
 */
export function entryFromItem(item: StoreAttributes, reversedBy: string, metadataJson?: string): WaldeLedgerEntry {
  return Object.freeze({
    id: text(item.id),
    book: text(item.book),
    date: text(item.date),
    recordedAt: text(item.recordedAt),
    description: text(item.description),
    lines: Object.freeze(linesOf(item.lines)),
    metadata: parseMetadata(metadataJson ?? item.metadataJson),
    postedBy: text(item.postedBy),
    reverses: text(item.reverses),
    reversedBy,
  });
}

/** Read a line item. */
export function lineRecordFromItem(item: StoreAttributes): WaldeLedgerLineRecord {
  return Object.freeze({
    entryId: text(item.entryId),
    line: Number(toBigInt(item.line)),
    date: text(item.date),
    recordedAt: text(item.recordedAt),
    description: text(item.description),
    currency: text(item.currency),
    debit: toBigInt(item.debit),
    credit: toBigInt(item.credit),
    memo: text(item.memo),
  });
}

/** Read a book item. */
export function bookFromItem(item: StoreAttributes): WaldeLedgerBook {
  return Object.freeze({ id: text(item.sk), firstPostedAt: text(item.firstPostedAt) });
}
