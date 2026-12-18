import type { WaldeAccountType, WaldeNormalBalance } from '../chart/account';

/**
 * The balance of one account of a book. `net` is raw, debits minus credits;
 * `balance` is signed by the account's normal balance: `net` for a
 * debit-normal account, `-net` for a credit-normal one. An account of the
 * chart that was never posted answers zeros and `updatedAt` `''`.
 */
export interface WaldeLedgerBalance {
  readonly account: string;
  readonly currency: string;
  readonly type: WaldeAccountType;
  readonly normalBalance: WaldeNormalBalance;
  readonly debits: bigint;
  readonly credits: bigint;
  readonly net: bigint;
  readonly balance: bigint;
  readonly updatedAt: string;
}

/** The totals of one currency inside a trial balance group. */
export interface WaldeTrialBalanceGroupTotals {
  readonly debits: bigint;
  readonly credits: bigint;
  readonly net: bigint;
  readonly balance: bigint;
}

/** One group of the trial balance: the posted accounts of one type, in code order. */
export interface WaldeTrialBalanceGroup {
  readonly type: WaldeAccountType;
  readonly rows: readonly WaldeLedgerBalance[];
  readonly totals: Readonly<Record<string, WaldeTrialBalanceGroupTotals>>;
}

/**
 * A book's trial balance: five groups in the order asset, liability,
 * equity, income, expense, the per-currency totals, and how it was read:
 * `snapshot` (one serializable read) or `balanced-reread` (row by row, read
 * again until every currency balanced).
 */
export interface WaldeTrialBalance {
  readonly groups: readonly WaldeTrialBalanceGroup[];
  readonly totals: Readonly<Record<string, { readonly debits: bigint; readonly credits: bigint }>>;
  readonly consistency: 'snapshot' | 'balanced-reread';
}

/** `signedBalance`: `net` for a debit-normal account, `-net` for a credit-normal one. */
export function signedBalance(net: bigint, normalBalance: WaldeNormalBalance): bigint {
  return normalBalance === 'debit' ? net : -net;
}
