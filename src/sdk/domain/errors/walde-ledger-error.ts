import { WaldeUserError } from './walde-user-error';

/**
 * Why a ledger operation was refused. Every reason comes from the data plane
 * of a handler and from the admin operations alike, except `not-found` (no
 * ledger of that name on the site) and `invalid-request` (a malformed
 * request), which the admin API answers, and `book-not-found`, which a read
 * of a book that was never posted answers.
 */
export type WaldeLedgerErrorReason =
  | 'unbalanced'
  | 'line-count'
  | 'invalid-entry'
  | 'metadata-too-large'
  | 'unknown-account'
  | 'account-deactivated'
  | 'currency-mismatch'
  | 'idempotency-conflict'
  | 'entry-not-found'
  | 'already-reversed'
  | 'not-reversible'
  | 'contention'
  | 'snapshot-unavailable'
  | 'book-not-found'
  | 'not-found'
  | 'invalid-request';

/** Every reason, in the order the docs list them. */
export const WALDE_LEDGER_ERROR_REASONS: readonly WaldeLedgerErrorReason[] = Object.freeze([
  'unbalanced',
  'line-count',
  'invalid-entry',
  'metadata-too-large',
  'unknown-account',
  'account-deactivated',
  'currency-mismatch',
  'idempotency-conflict',
  'entry-not-found',
  'already-reversed',
  'not-reversible',
  'contention',
  'snapshot-unavailable',
  'book-not-found',
  'not-found',
  'invalid-request',
]);

/**
 * A ledger operation refused by the ledger's rules: an entry that does not
 * balance or breaks a field rule (`details.field` names it), a line whose
 * account the chart refuses, a repeated `id` with another payload, a
 * reversal that cannot happen, or a post that lost to concurrent posts on
 * the same accounts through the retry budget.
 *
 * @example
 * ```typescript
 * throw new WaldeLedgerError('currency-mismatch', 'line 2, account 4000 is in USD, the line is in EUR.', { ledger: 'books', book: 'acme-srl', line: 2, account: '4000' });
 * ```
 */
export class WaldeLedgerError extends WaldeUserError {
  public readonly reason: WaldeLedgerErrorReason;

  constructor(reason: WaldeLedgerErrorReason, message: string, details?: Record<string, unknown>) {
    super(message, { ...(details ?? {}), reason });
    this.reason = reason;
  }
}
