import { WaldeSystemError } from './walde-system-error';

/**
 * A query named an index DynamoDB is still building: an index added by a
 * push is backfilled after the deploy ends, and answers queries once it is
 * active. The details are `store`, `index` and `tableName`.
 *
 * @example
 * ```typescript
 * throw new WaldeStoreIndexNotReadyError('Store "invoices": the index "byStatus" is still being built ...', cause, { store: 'invoices', index: 'byStatus' });
 * ```
 */
export class WaldeStoreIndexNotReadyError extends WaldeSystemError {
  constructor(message: string, cause: Error | undefined, details?: Record<string, unknown>) {
    super(message, cause, details);
  }
}
