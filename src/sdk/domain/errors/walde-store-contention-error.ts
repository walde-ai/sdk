import { WaldeSystemError } from './walde-system-error';

/**
 * A store transaction kept colliding with other transactions in flight on
 * the same documents: DynamoDB cancelled every attempt with a
 * `TransactionConflict` reason, and the SDK's retries (eight attempts with
 * full-jitter backoff) ran out. Nothing was written. The details are
 * `attempts` and, per operation, `reasons`.
 *
 * @example
 * ```typescript
 * throw new WaldeStoreContentionError('The transaction was cancelled by conflicting transactions 8 times ...', { attempts: 8 });
 * ```
 */
export class WaldeStoreContentionError extends WaldeSystemError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, undefined, details);
  }
}
