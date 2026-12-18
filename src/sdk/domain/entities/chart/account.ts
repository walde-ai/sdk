import { WaldeChartError } from '@/sdk/domain/errors/walde-chart-error';

/** The five account types of double-entry bookkeeping. */
export type WaldeAccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

/** The side that increases an account. */
export type WaldeNormalBalance = 'debit' | 'credit';

/** An account is active, or deactivated: it then refuses new postings and keeps its history. */
export type WaldeAccountStatus = 'active' | 'deactivated';

export const ACCOUNT_TYPES: readonly WaldeAccountType[] = Object.freeze(['asset', 'liability', 'equity', 'income', 'expense']);
export const NORMAL_BALANCES: readonly WaldeNormalBalance[] = Object.freeze(['debit', 'credit']);

/**
 * One account of a book of a chart, as every read and mutation answers it.
 * `updatedAt` is the later of the account's own change and its properties'.
 */
export interface WaldeAccount<TProperties = Record<string, unknown>> {
  readonly book: string;
  readonly code: string;
  readonly name: string;
  readonly type: WaldeAccountType;
  readonly normalBalance: WaldeNormalBalance;
  readonly currency: string;
  readonly status: WaldeAccountStatus;
  readonly properties: TProperties;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** The fields `create` takes; `properties` defaults to `{}`. */
export interface WaldeAccountInput<TProperties = Record<string, unknown>> {
  readonly code: string;
  readonly name: string;
  readonly type: WaldeAccountType;
  readonly normalBalance: WaldeNormalBalance;
  readonly currency: string;
  readonly properties?: TProperties;
}

/** What `create` did: created the account, or found one with the same values. */
export interface WaldeAccountCreateResult<TProperties = Record<string, unknown>> {
  readonly outcome: 'created' | 'existing';
  readonly account: WaldeAccount<TProperties>;
}

/** One page of a book's accounts in code order; `nextCursor` is `''` on the last page. */
export interface WaldeAccountPage<TProperties = Record<string, unknown>> {
  readonly items: WaldeAccount<TProperties>[];
  readonly nextCursor: string;
}

/** A chart as the admin listing names it. */
export interface WaldeChartSummary {
  readonly name: string;
  readonly terminationProtection: boolean;
  /** The names of the site's ledgers that post against this chart, sorted. */
  readonly ledgers: readonly string[];
}

/** A book id and an account code: 1 to 64 characters of letters, digits, `.`, `_`, `:` and `-`. */
export const ACCOUNT_IDENTIFIER_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
export const ACCOUNT_NAME_MAX_LENGTH = 256;
export const ACCOUNT_CURRENCY_PATTERN = /^[A-Z][A-Z0-9]{2,11}$/;
/** The largest serialized properties object: 256 KB of UTF-8 JSON. */
export const ACCOUNT_PROPERTIES_MAX_BYTES = 256 * 1024;
/** The bounds of a page of accounts. */
export const ACCOUNT_PAGE_MAX = 100;
export const ACCOUNT_PAGE_DEFAULT = 50;

/** The fields `create` compares with a stored account, in the order a conflict names them. */
export const ACCOUNT_COMPARED_FIELDS = Object.freeze(['name', 'type', 'normalBalance', 'currency', 'properties'] as const);

function describe(value: unknown): string {
  return value === undefined ? 'nothing' : JSON.stringify(value) ?? String(value);
}

function invalid(chart: string, field: string, rule: string, value: unknown): WaldeChartError {
  return new WaldeChartError(
    'invalid-account',
    `Chart "${chart}" refused the account: ${field} must be ${rule}; received ${describe(value)}.`,
    { chart, field },
  );
}

export function validateBook(chart: string, book: unknown): string {
  if (typeof book !== 'string' || !ACCOUNT_IDENTIFIER_PATTERN.test(book)) {
    throw invalid(chart, 'book', '1 to 64 characters of letters, digits, ".", "_", ":" or "-"', book);
  }
  return book;
}

export function validateCode(chart: string, code: unknown): string {
  if (typeof code !== 'string' || !ACCOUNT_IDENTIFIER_PATTERN.test(code)) {
    throw invalid(chart, 'code', '1 to 64 characters of letters, digits, ".", "_", ":" or "-"', code);
  }
  return code;
}

export function validateAccountName(chart: string, name: unknown): string {
  if (typeof name !== 'string' || name.length === 0 || name.length > ACCOUNT_NAME_MAX_LENGTH) {
    throw invalid(chart, 'name', `a string of 1 to ${ACCOUNT_NAME_MAX_LENGTH} characters`, name);
  }
  return name;
}

/** The account fields of a `create`, each checked against its rule; properties are checked by the chart. */
export function validateAccountInput(chart: string, input: unknown): Omit<WaldeAccountInput<unknown>, 'properties'> & { properties: unknown; propertiesGiven: boolean } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw invalid(chart, 'account', 'an object', input);
  }
  const record = input as Record<string, unknown>;
  const code = validateCode(chart, record.code);
  const name = validateAccountName(chart, record.name);
  if (!ACCOUNT_TYPES.includes(record.type as WaldeAccountType)) {
    throw invalid(chart, 'type', `one of ${ACCOUNT_TYPES.join(', ')}`, record.type);
  }
  if (!NORMAL_BALANCES.includes(record.normalBalance as WaldeNormalBalance)) {
    throw invalid(chart, 'normalBalance', 'debit or credit', record.normalBalance);
  }
  if (typeof record.currency !== 'string' || !ACCOUNT_CURRENCY_PATTERN.test(record.currency)) {
    throw invalid(chart, 'currency', 'an uppercase code of 3 to 12 letters or digits starting with a letter, such as EUR or POINTS', record.currency);
  }
  const propertiesGiven = record.properties !== undefined;
  return {
    code,
    name,
    type: record.type as WaldeAccountType,
    normalBalance: record.normalBalance as WaldeNormalBalance,
    currency: record.currency,
    properties: propertiesGiven ? record.properties : {},
    propertiesGiven,
  };
}

/** Deep equality of two JSON values, object members compared regardless of order. */
export function jsonEqual(left: unknown, right: unknown): boolean {
  if (left === right) {
    return true;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((item, index) => jsonEqual(item, right[index]));
  }
  if (typeof left === 'object' && left !== null && typeof right === 'object' && right !== null) {
    const leftKeys = Object.keys(left).filter((key) => (left as Record<string, unknown>)[key] !== undefined);
    const rightKeys = Object.keys(right).filter((key) => (right as Record<string, unknown>)[key] !== undefined);
    return leftKeys.length === rightKeys.length
      && leftKeys.every((key) => jsonEqual((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]));
  }
  return false;
}

/** The sort key of an account's core item. */
export function accountSortKey(code: string): string {
  return `A#${code}`;
}

/** The sort key of an account's properties item, which sorts right after its core item. */
export function accountPropertiesSortKey(code: string): string {
  return `A#${code}#P`;
}

/** The shape version of the account items. */
export const ACCOUNT_ITEM_SCHEMA_VERSION = 1;
