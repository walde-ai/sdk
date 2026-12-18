import type { WaldeAccountType, WaldeNormalBalance } from '@/sdk/domain/entities/chart/account';
import type {
  WaldeLedgerBook,
  WaldeLedgerEntry,
  WaldeLedgerLine,
  WaldeLedgerLineRecord,
} from './ledger-entry';
import type { WaldeLedgerBalance, WaldeTrialBalance } from './signed-balance';

/**
 * The JSON shapes of the ledger admin API: the SDK's types with every
 * amount a decimal string, since JSON has no `bigint`.
 */
export type WireOf<T> = T extends bigint
  ? string
  : T extends readonly (infer U)[]
    ? WireOf<U>[]
    : T extends Record<string, unknown>
      ? { [K in keyof T]: WireOf<T[K]> }
      : T;

/** One account's stored and folded totals that disagree, as `audit()` reports it. */
export interface WaldeLedgerAuditDiscrepancy {
  readonly account: string;
  readonly stored: { readonly debits: bigint; readonly credits: bigint };
  readonly folded: { readonly debits: bigint; readonly credits: bigint };
}

/** One page of a book's audit: the accounts checked and the ones whose balance item disagrees with their lines. */
export interface WaldeLedgerAudit {
  readonly checked: number;
  readonly discrepancies: readonly WaldeLedgerAuditDiscrepancy[];
  readonly nextCursor: string;
}

function amount(value: unknown): bigint {
  return typeof value === 'string' || typeof value === 'number' ? BigInt(value) : 0n;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** An entry input with its amounts as decimal strings; values that are not `bigint` pass through for the API to refuse. */
export function entryInputToWire(entry: unknown): unknown {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    return entry;
  }
  const record = entry as Record<string, unknown>;
  if (!Array.isArray(record.lines)) {
    return entry;
  }
  return {
    ...record,
    lines: record.lines.map((line: unknown) => {
      if (typeof line !== 'object' || line === null || Array.isArray(line)) {
        return line;
      }
      const wire: Record<string, unknown> = { ...(line as Record<string, unknown>) };
      for (const side of ['debit', 'credit'] as const) {
        if (typeof wire[side] === 'bigint') {
          wire[side] = (wire[side] as bigint).toString();
        }
      }
      return wire;
    }),
  };
}

export function lineFromWire(wire: Record<string, unknown>): WaldeLedgerLine {
  return Object.freeze({
    line: Number(wire.line),
    account: text(wire.account),
    currency: text(wire.currency),
    debit: amount(wire.debit),
    credit: amount(wire.credit),
    memo: text(wire.memo),
  });
}

export function entryFromWire(wire: Record<string, unknown>): WaldeLedgerEntry {
  return Object.freeze({
    id: text(wire.id),
    book: text(wire.book),
    date: text(wire.date),
    recordedAt: text(wire.recordedAt),
    description: text(wire.description),
    lines: Object.freeze((Array.isArray(wire.lines) ? wire.lines : []).map((line) => lineFromWire(line as Record<string, unknown>))),
    metadata: (typeof wire.metadata === 'object' && wire.metadata !== null ? wire.metadata : {}) as Record<string, unknown>,
    postedBy: text(wire.postedBy),
    reverses: text(wire.reverses),
    reversedBy: text(wire.reversedBy),
  });
}

export function balanceFromWire(wire: Record<string, unknown>): WaldeLedgerBalance {
  return Object.freeze({
    account: text(wire.account),
    currency: text(wire.currency),
    type: wire.type as WaldeAccountType,
    normalBalance: wire.normalBalance as WaldeNormalBalance,
    debits: amount(wire.debits),
    credits: amount(wire.credits),
    net: amount(wire.net),
    balance: amount(wire.balance),
    updatedAt: text(wire.updatedAt),
  });
}

export function lineRecordFromWire(wire: Record<string, unknown>): WaldeLedgerLineRecord {
  return Object.freeze({
    entryId: text(wire.entryId),
    line: Number(wire.line),
    date: text(wire.date),
    recordedAt: text(wire.recordedAt),
    description: text(wire.description),
    currency: text(wire.currency),
    debit: amount(wire.debit),
    credit: amount(wire.credit),
    memo: text(wire.memo),
  });
}

export function bookFromWire(wire: Record<string, unknown>): WaldeLedgerBook {
  return Object.freeze({ id: text(wire.id), firstPostedAt: text(wire.firstPostedAt) });
}

function mapRecord<T>(value: unknown, map: (entry: Record<string, unknown>) => T): Record<string, T> {
  const out: Record<string, T> = {};
  if (typeof value === 'object' && value !== null) {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = map(entry as Record<string, unknown>);
    }
  }
  return out;
}

export function trialBalanceFromWire(wire: Record<string, unknown>): WaldeTrialBalance {
  const groups = (Array.isArray(wire.groups) ? wire.groups : []).map((group: Record<string, unknown>) => Object.freeze({
    type: group.type as WaldeAccountType,
    rows: Object.freeze((Array.isArray(group.rows) ? group.rows : []).map((row) => balanceFromWire(row as Record<string, unknown>))),
    totals: Object.freeze(mapRecord(group.totals, (total) => ({
      debits: amount(total.debits),
      credits: amount(total.credits),
      net: amount(total.net),
      balance: amount(total.balance),
    }))),
  }));
  return Object.freeze({
    groups: Object.freeze(groups),
    totals: Object.freeze(mapRecord(wire.totals, (total) => ({ debits: amount(total.debits), credits: amount(total.credits) }))),
    consistency: wire.consistency === 'balanced-reread' ? 'balanced-reread' : 'snapshot',
  });
}

export function auditFromWire(wire: Record<string, unknown>): WaldeLedgerAudit {
  const pair = (value: unknown): { debits: bigint; credits: bigint } => {
    const record = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
    return { debits: amount(record.debits), credits: amount(record.credits) };
  };
  return Object.freeze({
    checked: Number(wire.checked ?? 0),
    discrepancies: Object.freeze((Array.isArray(wire.discrepancies) ? wire.discrepancies : []).map((entry: Record<string, unknown>) => Object.freeze({
      account: text(entry.account),
      stored: pair(entry.stored),
      folded: pair(entry.folded),
    }))),
    nextCursor: text(wire.nextCursor),
  });
}
