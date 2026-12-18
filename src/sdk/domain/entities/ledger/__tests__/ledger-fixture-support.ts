import type { StoreTransactionOperation } from '@/sdk/domain/ports/out/store-engine';
import type { StoreConditionNode } from '@/sdk/domain/entities/store-condition';
import type { LedgerTables } from '../../ledger-definition';
import type { LedgerAccountFacts, WaldeLedgerEntry } from '../ledger-entry';

/** The path of the fixture the SDK builders and the API mirror both pass. */
export const LEDGER_FIXTURE_RELATIVE_PATH = '../../../../../../../api/src/domain/entities/ledger/ledger-post-transaction.fixtures.json';

export interface WireLine {
  account?: unknown;
  currency?: unknown;
  debit?: unknown;
  credit?: unknown;
  memo?: unknown;
  line?: unknown;
}

export interface LedgerFixtureCase {
  name: string;
  kind: 'post' | 'reversal';
  book: string;
  chart: string;
  recordedAt: string;
  postedBy: string;
  entry?: unknown;
  accounts?: Record<string, LedgerAccountFacts>;
  original?: Record<string, unknown>;
  reverse?: unknown;
  expected: { error: { reason: string; field?: string } } | { payloadHash: string; operations: unknown[] };
}

export const FIXTURE_TABLES: LedgerTables = {
  journal: { resourceKind: 'ledger', name: 'books-journal', partitionKey: 'pk', sortKey: 'sk', indexes: [] },
  balances: { resourceKind: 'ledger', name: 'books-balances', partitionKey: 'pk', sortKey: 'sk', indexes: [] },
  chart: { resourceKind: 'chart', name: 'italian-gaap', partitionKey: 'pk', sortKey: 'sk', indexes: [] },
};

function sdkAmount(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  if (value === '0') {
    return undefined;
  }
  return /^-?\d+$/.test(value) ? BigInt(value) : value;
}

/** A wire entry input as the SDK takes it: a "0" amount is absent, any other decimal a bigint. */
export function sdkEntryOf(wire: unknown): unknown {
  if (typeof wire !== 'object' || wire === null || Array.isArray(wire)) {
    return wire;
  }
  const record = wire as Record<string, unknown>;
  if (!Array.isArray(record.lines)) {
    return record;
  }
  return {
    ...record,
    lines: record.lines.map((line: unknown) => {
      if (typeof line !== 'object' || line === null || Array.isArray(line)) {
        return line;
      }
      const wireLine = line as WireLine;
      const converted: Record<string, unknown> = { ...wireLine };
      delete converted.debit;
      delete converted.credit;
      const debit = sdkAmount(wireLine.debit);
      const credit = sdkAmount(wireLine.credit);
      if (debit !== undefined) {
        converted.debit = debit;
      }
      if (credit !== undefined) {
        converted.credit = credit;
      }
      return converted;
    }),
  };
}

/** A wire entry (as read back) as the SDK's entry. */
export function sdkStoredEntryOf(wire: Record<string, unknown>): WaldeLedgerEntry {
  return {
    id: String(wire.id),
    book: String(wire.book),
    date: String(wire.date),
    recordedAt: String(wire.recordedAt),
    description: String(wire.description ?? ''),
    lines: (wire.lines as WireLine[]).map((line) => ({
      line: Number(line.line),
      account: String(line.account),
      currency: String(line.currency),
      debit: BigInt(String(line.debit)),
      credit: BigInt(String(line.credit)),
      memo: String(line.memo ?? ''),
    })),
    metadata: (wire.metadata ?? {}) as Record<string, unknown>,
    postedBy: String(wire.postedBy ?? ''),
    reverses: String(wire.reverses ?? ''),
    reversedBy: String(wire.reversedBy ?? ''),
  };
}

/** Every number and bigint as a decimal string, recursively. */
export function neutralValue(value: unknown): unknown {
  if (typeof value === 'number' || typeof value === 'bigint') {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map(neutralValue);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, neutralValue(item)]));
  }
  return value;
}

function tableOf(name: string): string {
  if (name === FIXTURE_TABLES.journal.name) return 'journal';
  if (name === FIXTURE_TABLES.balances.name) return 'balances';
  if (name === FIXTURE_TABLES.chart.name) return 'chart';
  return name;
}

function neutralWhen(node: StoreConditionNode): Record<string, unknown> {
  const conditions = node.kind === 'and' ? node.conditions : [node];
  return Object.fromEntries(conditions.map((condition) => {
    if (condition.kind !== 'compare' || condition.operator !== 'eq') {
      throw new Error(`unexpected condition ${JSON.stringify(condition)}`);
    }
    return [condition.attribute, neutralValue(condition.value)];
  }));
}

/** A transaction operation in the fixture's neutral form. */
export function neutralOperation(operation: StoreTransactionOperation): Record<string, unknown> {
  const base = { kind: operation.kind, table: tableOf(operation.table.name), pk: operation.key.value, sk: operation.key.sort?.value };
  switch (operation.kind) {
    case 'create':
      return { ...base, item: neutralValue(operation.attributes) };
    case 'update':
      return { ...base, set: neutralValue(operation.set), add: neutralValue(operation.add) };
    case 'check':
      return { ...base, when: neutralWhen(operation.when) };
    default:
      throw new Error(`unexpected operation kind ${operation.kind}`);
  }
}
