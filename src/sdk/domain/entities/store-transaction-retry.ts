/**
 * The retry policy of a store transaction that collides with another
 * transaction in flight: DynamoDB cancels it with a `TransactionConflict`
 * reason and the AWS SDKs do not retry it. The SDK retries with full-jitter
 * exponential backoff — a random wait between zero and
 * `min(capMs, baseMs * 2^attempt)` — and after the last attempt resolves to
 * `WaldeStoreContentionError`. Eight attempts fit well inside the 30-second
 * timeout of a handler.
 */
export interface StoreTransactionRetryPolicy {
  /** The attempts in all, the first one included. */
  readonly attempts: number;
  /** The backoff ceiling of the first retry, in milliseconds. */
  readonly baseMs: number;
  /** The highest backoff ceiling, in milliseconds. */
  readonly capMs: number;
}

export const STORE_TRANSACTION_RETRY: StoreTransactionRetryPolicy = Object.freeze({
  attempts: 8,
  baseMs: 25,
  capMs: 1000,
});

/**
 * The wait before the retry that follows attempt `attempt` (zero-based):
 * full jitter over the exponential ceiling. `random` answers a number in
 * [0, 1), injectable for tests.
 */
export function storeTransactionBackoffMs(
  policy: StoreTransactionRetryPolicy,
  attempt: number,
  random: () => number = Math.random,
): number {
  const ceiling = Math.min(policy.capMs, policy.baseMs * 2 ** attempt);
  return Math.floor(random() * ceiling);
}
