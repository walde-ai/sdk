import { WaldeLedgerError } from '@/sdk/domain/errors/walde-ledger-error';
import type { WaldeAccountStatus, WaldeAccountType, WaldeNormalBalance } from '../chart/account';

/** One line of a posted entry: both amounts present, one of them `0n`. */
export interface WaldeLedgerLine {
  readonly line: number;
  readonly account: string;
  readonly currency: string;
  readonly debit: bigint;
  readonly credit: bigint;
  readonly memo: string;
}

/**
 * A posted entry, as every read and post answers it. `postedBy` is the
 * tenant user's email for a manual entry, or the user's id when they have no
 * verified email, and `''` for a handler's;
 * `reverses` names the entry a reversal undoes, and `reversedBy` the
 * reversal that undid this one, both `''` when there is none.
 */
export interface WaldeLedgerEntry {
  readonly id: string;
  readonly book: string;
  readonly date: string;
  readonly recordedAt: string;
  readonly description: string;
  readonly lines: readonly WaldeLedgerLine[];
  readonly metadata: Record<string, unknown>;
  readonly postedBy: string;
  readonly reverses: string;
  readonly reversedBy: string;
}

/** One line of a post: exactly one of `debit` or `credit`, a positive bigint below 10^30. */
export interface WaldeLedgerLineInput {
  readonly account: string;
  readonly currency: string;
  readonly debit?: bigint;
  readonly credit?: bigint;
  readonly memo?: string;
}

/** What `entries().post(...)` takes. `metadata` is required; use `{}` for none. */
export interface WaldeLedgerEntryInput {
  readonly id: string;
  readonly date: string;
  readonly description?: string;
  readonly lines: readonly WaldeLedgerLineInput[];
  readonly metadata: Record<string, unknown>;
}

/** What `entries().reverse(id, ...)` takes. */
export interface WaldeLedgerReverseInput {
  readonly date: string;
  readonly description?: string;
}

/** What a post or a reversal did: recorded the entry, or found it recorded with the same payload. */
export interface WaldeLedgerPostResult {
  readonly outcome: 'posted' | 'duplicate';
  readonly entry: WaldeLedgerEntry;
}

/** One page of entries in `recordedAt` order; `nextCursor` is `''` on the last page. */
export interface WaldeLedgerEntryPage {
  readonly items: readonly WaldeLedgerEntry[];
  readonly nextCursor: string;
}

/** A book of a ledger, as `books().list()` answers it. */
export interface WaldeLedgerBook {
  readonly id: string;
  readonly firstPostedAt: string;
}

export interface WaldeLedgerBookPage {
  readonly items: readonly WaldeLedgerBook[];
  readonly nextCursor: string;
}

/** One line of an account's history, as `lines(...)` answers it. */
export interface WaldeLedgerLineRecord {
  readonly entryId: string;
  readonly line: number;
  readonly date: string;
  readonly recordedAt: string;
  readonly description: string;
  readonly currency: string;
  readonly debit: bigint;
  readonly credit: bigint;
  readonly memo: string;
}

export interface WaldeLedgerLinePage {
  readonly items: readonly WaldeLedgerLineRecord[];
  readonly nextCursor: string;
}

/** A ledger as the admin listing names it. */
export interface WaldeLedgerSummary {
  readonly name: string;
  readonly chart: string;
  readonly books: number;
  readonly terminationProtection: boolean;
}

/** What a post needs to know of each account it touches, from the chart's core item. */
export interface LedgerAccountFacts {
  readonly type: WaldeAccountType;
  readonly normalBalance: WaldeNormalBalance;
  readonly currency: string;
  readonly status: WaldeAccountStatus;
}

/** A book id and an account code: 1 to 64 characters of letters, digits, `.`, `_`, `:` and `-`. */
export const LEDGER_IDENTIFIER_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
/** An entry id: 1 to 128 characters of the same set. */
export const LEDGER_ENTRY_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
/** The prefix of every reversal's id, reserved: a posted id cannot start with it. */
export const LEDGER_REVERSAL_PREFIX = 'reversal:';
export const LEDGER_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const LEDGER_CURRENCY_PATTERN = /^[A-Z][A-Z0-9]{2,11}$/;
export const LEDGER_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export const LEDGER_TEXT_MAX_LENGTH = 256;
export const LEDGER_MIN_LINES = 2;
export const LEDGER_MAX_LINES = 10;
/** Amounts are below 10^30 minor units. */
export const LEDGER_AMOUNT_LIMIT = 10n ** 30n;
/** The largest `metadata`: 16 KB of UTF-8 JSON. */
export const LEDGER_METADATA_MAX_BYTES = 16 * 1024;
/** The bounds of a page of a listing. */
export const LEDGER_PAGE_MAX = 100;
export const LEDGER_PAGE_DEFAULT = 50;
/** The most accounts one `balances(...)` reads. */
export const LEDGER_BALANCES_MAX = 100;
export const LEDGER_FROM_DEFAULT = '0000-01-01T00:00:00.000Z';
export const LEDGER_TO_DEFAULT = '9999-12-31T23:59:59.999Z';
export const LEDGER_ITEM_SCHEMA_VERSION = 1;

export function describeValue(value: unknown): string {
  if (value === undefined) {
    return 'nothing';
  }
  if (typeof value === 'bigint') {
    return `${value}n`;
  }
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The `invalid-entry` refusal of one field. */
export function invalidEntry(field: string, rule: string, value: unknown, details: Record<string, unknown> = {}): WaldeLedgerError {
  return new WaldeLedgerError('invalid-entry', `${field} must be ${rule}; received ${describeValue(value)}.`, { ...details, field });
}

/** The `invalid-request` refusal of a read's parameter. */
export function invalidRequest(field: string, rule: string, value: unknown, details: Record<string, unknown> = {}): WaldeLedgerError {
  return new WaldeLedgerError('invalid-request', `${field} must be ${rule}; received ${describeValue(value)}.`, { ...details, field });
}

/** A real calendar date in `YYYY-MM-DD`. */
export function isLedgerDate(value: unknown): value is string {
  if (typeof value !== 'string' || !LEDGER_DATE_PATTERN.test(value)) {
    return false;
  }
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function validateBookId(book: unknown, reason: 'invalid-entry' | 'invalid-request' = 'invalid-request'): string {
  if (typeof book !== 'string' || !LEDGER_IDENTIFIER_PATTERN.test(book)) {
    const refuse = reason === 'invalid-entry' ? invalidEntry : invalidRequest;
    throw refuse('book', '1 to 64 characters of letters, digits, ".", "_", ":" or "-"', book);
  }
  return book;
}

export function validateAccountCode(account: unknown, field = 'account'): string {
  if (typeof account !== 'string' || !LEDGER_IDENTIFIER_PATTERN.test(account)) {
    throw invalidRequest(field, '1 to 64 characters of letters, digits, ".", "_", ":" or "-"', account);
  }
  return account;
}

export function validateEntryIdForRead(id: unknown): string {
  if (typeof id !== 'string' || !LEDGER_ENTRY_ID_PATTERN.test(id)) {
    throw invalidRequest('id', '1 to 128 characters of letters, digits, ".", "_", ":" or "-"', id);
  }
  return id;
}

export function validatePageLimit(limit: unknown): number {
  if (limit === undefined) {
    return LEDGER_PAGE_DEFAULT;
  }
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > LEDGER_PAGE_MAX) {
    throw invalidRequest('limit', `an integer from 1 to ${LEDGER_PAGE_MAX}`, limit);
  }
  return limit;
}

export function validateCursor(cursor: unknown): string {
  if (cursor === undefined) {
    return '';
  }
  if (typeof cursor !== 'string') {
    throw invalidRequest('cursor', 'a string', cursor);
  }
  return cursor;
}

export function validateTimestamp(field: 'from' | 'to', value: unknown): string {
  if (value === undefined) {
    return field === 'from' ? LEDGER_FROM_DEFAULT : LEDGER_TO_DEFAULT;
  }
  if (typeof value !== 'string' || !LEDGER_TIMESTAMP_PATTERN.test(value)) {
    throw invalidRequest(field, 'an ISO timestamp such as 2026-12-17T10:42:03.118Z', value);
  }
  return value;
}

/** A line's amounts as wire strings, the form the payload hash and the wire carry. */
export function amountString(value: bigint): string {
  return value.toString();
}
