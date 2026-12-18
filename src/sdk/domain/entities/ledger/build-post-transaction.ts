import { Result, err, ok } from '@/std';
import { WaldeLedgerError } from '@/sdk/domain/errors/walde-ledger-error';
import type { StoreTransactionOperation } from '@/sdk/domain/ports/out/store-engine';
import type { LedgerTables } from '../ledger-definition';
import {
  LEDGER_AMOUNT_LIMIT,
  LEDGER_CURRENCY_PATTERN,
  LEDGER_ENTRY_ID_PATTERN,
  LEDGER_IDENTIFIER_PATTERN,
  LEDGER_ITEM_SCHEMA_VERSION,
  LEDGER_MAX_LINES,
  LEDGER_METADATA_MAX_BYTES,
  LEDGER_MIN_LINES,
  LEDGER_REVERSAL_PREFIX,
  LEDGER_TEXT_MAX_LENGTH,
  invalidEntry,
  isLedgerDate,
  isPlainObject,
  type LedgerAccountFacts,
  type WaldeLedgerEntry,
  type WaldeLedgerLine,
} from './ledger-entry';
import { entryPayloadHash } from './entry-payload-hash';
import { balanceItemKey, chartAccountKey, dayRowKey, entryItemKey, lineItemKey } from './ledger-items';

/** An entry that passed the field rules, normalized: both amounts on every line, numbered lines. */
export interface ValidatedLedgerEntry {
  readonly id: string;
  readonly date: string;
  readonly description: string;
  readonly lines: readonly WaldeLedgerLine[];
  readonly metadata: Record<string, unknown>;
  readonly metadataJson: string;
}

/** What the builders answer: the hash, the entry as it will be stored, the transaction, and the accounts touched. */
export interface BuiltLedgerTransaction {
  readonly payloadHash: string;
  readonly entry: WaldeLedgerEntry;
  readonly operations: readonly StoreTransactionOperation[];
  /** The distinct accounts, in the order the lines first name them. */
  readonly accounts: readonly string[];
}

const TEXT_RULE = `a string of at most ${LEDGER_TEXT_MAX_LENGTH} characters`;
const AMOUNT_RULE = 'a positive bigint below 10^30 (minor units), or absent';

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function validText(value: unknown): value is string | undefined {
  return value === undefined || (typeof value === 'string' && value.length <= LEDGER_TEXT_MAX_LENGTH);
}

function validAmount(value: unknown): boolean {
  return value === undefined || (typeof value === 'bigint' && value > 0n && value < LEDGER_AMOUNT_LIMIT);
}

/**
 * Check an entry's fields, in the order the ledger contract fixes, and
 * normalize it. Throws `WaldeLedgerError` on the first broken rule:
 * `invalid-entry` naming the field, `line-count`, `metadata-too-large`, or
 * `unbalanced` with every currency's totals.
 */
export function validateLedgerEntry(raw: unknown): ValidatedLedgerEntry {
  if (!isPlainObject(raw)) {
    throw invalidEntry('entry', 'an object', raw);
  }
  const id = raw.id;
  if (typeof id !== 'string' || !LEDGER_ENTRY_ID_PATTERN.test(id) || id.startsWith(LEDGER_REVERSAL_PREFIX)) {
    throw invalidEntry('id', `1 to 128 characters of letters, digits, ".", "_", ":" or "-", not starting with "${LEDGER_REVERSAL_PREFIX}"`, id);
  }
  if (!isLedgerDate(raw.date)) {
    throw invalidEntry('date', 'a calendar date written YYYY-MM-DD', raw.date);
  }
  const date = raw.date;
  if (!validText(raw.description)) {
    throw invalidEntry('description', TEXT_RULE, raw.description);
  }
  const description = raw.description ?? '';
  if (!Array.isArray(raw.lines)) {
    throw invalidEntry('lines', 'an array of 2 to 10 lines', raw.lines);
  }
  if (raw.lines.length < LEDGER_MIN_LINES || raw.lines.length > LEDGER_MAX_LINES) {
    throw new WaldeLedgerError('line-count', `an entry has ${LEDGER_MIN_LINES} to ${LEDGER_MAX_LINES} lines; received ${raw.lines.length}.`, { lines: raw.lines.length });
  }
  const lines: WaldeLedgerLine[] = raw.lines.map((rawLine: unknown, index: number): WaldeLedgerLine => {
    const number = index + 1;
    const field = `lines[${number}]`;
    if (!isPlainObject(rawLine)) {
      throw invalidEntry(field, 'an object', rawLine);
    }
    if (typeof rawLine.account !== 'string' || !LEDGER_IDENTIFIER_PATTERN.test(rawLine.account)) {
      throw invalidEntry(`${field}.account`, '1 to 64 characters of letters, digits, ".", "_", ":" or "-"', rawLine.account);
    }
    if (typeof rawLine.currency !== 'string' || !LEDGER_CURRENCY_PATTERN.test(rawLine.currency)) {
      throw invalidEntry(`${field}.currency`, 'an uppercase code of 3 to 12 letters or digits starting with a letter, such as EUR', rawLine.currency);
    }
    if (!validText(rawLine.memo)) {
      throw invalidEntry(`${field}.memo`, TEXT_RULE, rawLine.memo);
    }
    if (!validAmount(rawLine.debit)) {
      throw invalidEntry(`${field}.debit`, AMOUNT_RULE, rawLine.debit);
    }
    if (!validAmount(rawLine.credit)) {
      throw invalidEntry(`${field}.credit`, AMOUNT_RULE, rawLine.credit);
    }
    const debit = rawLine.debit as bigint | undefined;
    const credit = rawLine.credit as bigint | undefined;
    if ((debit === undefined) === (credit === undefined)) {
      throw invalidEntry(field, 'a line with exactly one of debit or credit', { debit, credit });
    }
    return Object.freeze({
      line: number,
      account: rawLine.account,
      currency: rawLine.currency,
      debit: debit ?? 0n,
      credit: credit ?? 0n,
      memo: (rawLine.memo as string | undefined) ?? '',
    });
  });
  if (!isPlainObject(raw.metadata)) {
    throw invalidEntry('metadata', 'a JSON object (use {} for none)', raw.metadata);
  }
  let metadataJson: string;
  try {
    metadataJson = JSON.stringify(raw.metadata);
  } catch (error) {
    throw invalidEntry('metadata', `a JSON object that serializes (${error instanceof Error ? error.message : String(error)})`, '[unserializable]');
  }
  const bytes = utf8ByteLength(metadataJson);
  if (bytes > LEDGER_METADATA_MAX_BYTES) {
    throw new WaldeLedgerError('metadata-too-large', `metadata takes ${bytes} bytes as JSON, over the limit of ${LEDGER_METADATA_MAX_BYTES}.`, { bytes, maxBytes: LEDGER_METADATA_MAX_BYTES });
  }
  assertBalanced(lines);
  return Object.freeze({ id, date, description, lines: Object.freeze(lines), metadata: JSON.parse(metadataJson) as Record<string, unknown>, metadataJson });
}

/** Debits equal credits in every currency, with no conversion; else `unbalanced` with every currency's totals. */
export function assertBalanced(lines: readonly WaldeLedgerLine[]): void {
  const totals = new Map<string, { debits: bigint; credits: bigint }>();
  for (const line of lines) {
    const total = totals.get(line.currency) ?? { debits: 0n, credits: 0n };
    totals.set(line.currency, { debits: total.debits + line.debit, credits: total.credits + line.credit });
  }
  const currencies = [...totals.keys()].sort();
  const unbalanced = currencies.filter((currency) => totals.get(currency)!.debits !== totals.get(currency)!.credits);
  if (unbalanced.length > 0) {
    const described = unbalanced.map((currency) => `${currency} (debits ${totals.get(currency)!.debits}, credits ${totals.get(currency)!.credits})`);
    throw new WaldeLedgerError('unbalanced', `debits and credits differ in ${described.join('; ')}.`, {
      totals: Object.fromEntries(currencies.map((currency) => [currency, { debits: totals.get(currency)!.debits.toString(), credits: totals.get(currency)!.credits.toString() }])),
    });
  }
}

/** The distinct accounts of the lines, in first-appearance order. */
export function distinctAccounts(lines: readonly WaldeLedgerLine[]): string[] {
  return [...new Set(lines.map((line) => line.account))];
}

/**
 * Check every line, in order, against its account's facts: missing from the
 * chart for this book is `unknown-account`, deactivated is
 * `account-deactivated`, another currency is `currency-mismatch`.
 */
export function checkLinesAgainstAccounts(
  lines: readonly WaldeLedgerLine[],
  accounts: Readonly<Record<string, LedgerAccountFacts | undefined>>,
  context: { book: string; chart: string },
): void {
  for (const line of lines) {
    const facts = Object.prototype.hasOwnProperty.call(accounts, line.account) ? accounts[line.account] : undefined;
    const details = { book: context.book, chart: context.chart, line: line.line, account: line.account };
    if (facts === undefined) {
      throw new WaldeLedgerError('unknown-account', `line ${line.line}: no account "${line.account}" in book "${context.book}" of chart "${context.chart}".`, details);
    }
    if (facts.status === 'deactivated') {
      throw new WaldeLedgerError('account-deactivated', `line ${line.line}, account ${line.account} is deactivated.`, details);
    }
    if (facts.currency !== line.currency) {
      throw new WaldeLedgerError('currency-mismatch', `line ${line.line}, account ${line.account} is in ${facts.currency}, the line is in ${line.currency}.`, {
        ...details,
        accountCurrency: facts.currency,
        lineCurrency: line.currency,
      });
    }
  }
}

function hashedLines(lines: readonly WaldeLedgerLine[]): { account: string; currency: string; debit: string; credit: string; memo: string }[] {
  return lines.map((line) => ({ account: line.account, currency: line.currency, debit: line.debit.toString(), credit: line.credit.toString(), memo: line.memo }));
}

interface JournalWritesInput {
  readonly tables: LedgerTables;
  readonly book: string;
  readonly recordedAt: string;
  readonly postedBy: string;
  readonly reverses: string;
  readonly payloadHash: string;
  readonly entry: ValidatedLedgerEntry;
}

/** The journal creates of an entry: the entry item, its day-bucket row, then one item per line. */
function journalWrites(input: JournalWritesInput): StoreTransactionOperation[] {
  const { tables, book, recordedAt, entry } = input;
  const storedLines = entry.lines.map((line) => ({ line: line.line, account: line.account, currency: line.currency, debit: line.debit, credit: line.credit, memo: line.memo }));
  const common = {
    schemaVersion: LEDGER_ITEM_SCHEMA_VERSION,
    id: entry.id,
    book,
    date: entry.date,
    description: entry.description,
    recordedAt,
    lines: storedLines,
  };
  const trailer = { postedBy: input.postedBy, reverses: input.reverses, payloadHash: input.payloadHash };
  const operations: StoreTransactionOperation[] = [
    { kind: 'create', table: tables.journal, key: entryItemKey(book, entry.id), attributes: { ...common, metadataJson: entry.metadataJson, ...trailer } },
    { kind: 'create', table: tables.journal, key: dayRowKey(book, recordedAt, entry.id), attributes: { ...common, ...trailer } },
  ];
  for (const line of entry.lines) {
    operations.push({
      kind: 'create',
      table: tables.journal,
      key: lineItemKey(book, line.account, recordedAt, entry.id, line.line),
      attributes: {
        schemaVersion: LEDGER_ITEM_SCHEMA_VERSION,
        entryId: entry.id,
        line: line.line,
        date: entry.date,
        recordedAt,
        description: entry.description,
        currency: line.currency,
        debit: line.debit,
        credit: line.credit,
        memo: line.memo,
      },
    });
  }
  return operations;
}

/** Fold the lines per account: two lines on one account are one balance change. */
function foldedAmounts(lines: readonly WaldeLedgerLine[]): Map<string, { currency: string; debits: bigint; credits: bigint }> {
  const folded = new Map<string, { currency: string; debits: bigint; credits: bigint }>();
  for (const line of lines) {
    const current = folded.get(line.account) ?? { currency: line.currency, debits: 0n, credits: 0n };
    folded.set(line.account, { currency: current.currency, debits: current.debits + line.debit, credits: current.credits + line.credit });
  }
  return folded;
}

function storedEntry(entry: ValidatedLedgerEntry, book: string, recordedAt: string, postedBy: string, reverses: string): WaldeLedgerEntry {
  return Object.freeze({
    id: entry.id,
    book,
    date: entry.date,
    recordedAt,
    description: entry.description,
    lines: entry.lines,
    metadata: entry.metadata,
    postedBy,
    reverses,
    reversedBy: '',
  });
}

export interface BuildPostTransactionInput {
  readonly tables: LedgerTables;
  readonly chart: string;
  readonly book: string;
  readonly entry: unknown;
  readonly recordedAt: string;
  readonly postedBy: string;
  /** The facts of the entry's accounts from the chart's core items; a missing account is absent. */
  readonly accounts: Readonly<Record<string, LedgerAccountFacts | undefined>>;
}

/**
 * `buildPostTransaction`, the pure core of a post. It validates the entry
 * (fields, line count, metadata size, balance per currency, then every line
 * against the chart's facts), computes `entryPayloadHash`, and answers the
 * one transaction a post is, in this order: the entry item, its day-bucket
 * row, one item per line, one balance update per distinct account (adding
 * debits, credits and net, setting the account's currency, type, normal
 * balance and `updatedAt`), and one chart check per distinct account
 * requiring it to be active and in the line's currency. At 10 lines over 10
 * accounts that is 32 operations. The API mirrors it in
 * `buildLedgerPostTransaction`, pinned by a shared fixture.
 */
export async function buildPostTransaction(input: BuildPostTransactionInput): Promise<Result<BuiltLedgerTransaction, WaldeLedgerError>> {
  let entry: ValidatedLedgerEntry;
  try {
    entry = validateLedgerEntry(input.entry);
    checkLinesAgainstAccounts(entry.lines, input.accounts, { book: input.book, chart: input.chart });
  } catch (error) {
    if (error instanceof WaldeLedgerError) {
      return err(error);
    }
    throw error;
  }
  const payloadHash = await entryPayloadHash({ id: entry.id, date: entry.date, description: entry.description, lines: hashedLines(entry.lines), metadata: entry.metadata });
  const operations = journalWrites({ tables: input.tables, book: input.book, recordedAt: input.recordedAt, postedBy: input.postedBy, reverses: '', payloadHash, entry });
  const folded = foldedAmounts(entry.lines);
  const accounts = [...folded.keys()];
  for (const account of accounts) {
    const amounts = folded.get(account)!;
    const facts = input.accounts[account]!;
    operations.push({
      kind: 'update',
      table: input.tables.balances,
      key: balanceItemKey(input.book, account),
      set: { schemaVersion: LEDGER_ITEM_SCHEMA_VERSION, currency: amounts.currency, type: facts.type, normalBalance: facts.normalBalance, updatedAt: input.recordedAt },
      add: { debits: amounts.debits, credits: amounts.credits, net: amounts.debits - amounts.credits },
    });
  }
  for (const account of accounts) {
    operations.push({
      kind: 'check',
      table: input.tables.chart,
      key: chartAccountKey(input.book, account),
      when: {
        kind: 'and',
        conditions: [
          { kind: 'compare', attribute: 'status', operator: 'eq', value: 'active' },
          { kind: 'compare', attribute: 'currency', operator: 'eq', value: folded.get(account)!.currency },
        ],
      },
    });
  }
  return ok({ payloadHash, entry: storedEntry(entry, input.book, input.recordedAt, input.postedBy, ''), operations, accounts });
}

export interface BuildReversalInput {
  readonly tables: LedgerTables;
  readonly book: string;
  /** The entry to reverse, as read strongly. */
  readonly original: WaldeLedgerEntry;
  /** `{ date, description? }`. */
  readonly reverse: unknown;
  readonly recordedAt: string;
  readonly postedBy: string;
}

/** The id of the reversal of an entry: `reversal:<id>`. */
export function reversalIdOf(id: string): string {
  return `${LEDGER_REVERSAL_PREFIX}${id}`;
}

/**
 * `buildReversal`: the reversal of a posted entry. It refuses a reversal
 * of a reversal (`not-reversible`), derives the id `reversal:<id>` and the
 * `reverses` link, flips every line, and answers the post's transaction
 * without the chart checks: an entry stays reversible after its accounts
 * are deactivated. The create of the reversal's entry item is what makes a
 * reversal happen at most once. Its balance updates set only the currency
 * and `updatedAt`: the original's post already stored the type and normal
 * balance.
 */
export async function buildReversal(input: BuildReversalInput): Promise<Result<BuiltLedgerTransaction, WaldeLedgerError>> {
  const { original } = input;
  if (original.reverses !== '' || original.id.startsWith(LEDGER_REVERSAL_PREFIX)) {
    return err(new WaldeLedgerError('not-reversible', `entry "${original.id}" is a reversal; post a new entry instead.`, { book: input.book, id: original.id }));
  }
  const raw = input.reverse;
  if (!isPlainObject(raw)) {
    return err(invalidEntry('reverse', 'an object { date, description }', raw));
  }
  if (!isLedgerDate(raw.date)) {
    return err(invalidEntry('date', 'a calendar date written YYYY-MM-DD', raw.date));
  }
  if (!validText(raw.description)) {
    return err(invalidEntry('description', TEXT_RULE, raw.description));
  }
  const lines = original.lines.map((line): WaldeLedgerLine => Object.freeze({ ...line, debit: line.credit, credit: line.debit }));
  const entry: ValidatedLedgerEntry = Object.freeze({
    id: reversalIdOf(original.id),
    date: raw.date,
    description: (raw.description as string | undefined) ?? '',
    lines: Object.freeze(lines),
    metadata: {},
    metadataJson: '{}',
  });
  const payloadHash = await entryPayloadHash({ id: entry.id, date: entry.date, description: entry.description, lines: hashedLines(entry.lines), metadata: entry.metadata });
  const operations = journalWrites({ tables: input.tables, book: input.book, recordedAt: input.recordedAt, postedBy: input.postedBy, reverses: original.id, payloadHash, entry });
  const folded = foldedAmounts(entry.lines);
  const accounts = [...folded.keys()];
  for (const account of accounts) {
    const amounts = folded.get(account)!;
    operations.push({
      kind: 'update',
      table: input.tables.balances,
      key: balanceItemKey(input.book, account),
      set: { schemaVersion: LEDGER_ITEM_SCHEMA_VERSION, currency: amounts.currency, updatedAt: input.recordedAt },
      add: { debits: amounts.debits, credits: amounts.credits, net: amounts.debits - amounts.credits },
    });
  }
  return ok({ payloadHash, entry: storedEntry(entry, input.book, input.recordedAt, input.postedBy, original.id), operations, accounts });
}
