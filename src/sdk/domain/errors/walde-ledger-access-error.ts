import { WaldeUserError } from './walde-user-error';

/**
 * A ledger operation no grant of the running handler covers, answered
 * before any request reaches a table. The details are `handler`, `ledger`,
 * `ledgerClass`, `capability` and `grantedCapabilities`.
 *
 * @example
 * ```typescript
 * throw new WaldeLedgerAccessError(
 *   'The Cloud API handler ReadBooks does not grant post on the ledger "books". Add Books.grant().post() to its readonly permissions.',
 *   { handler: 'ReadBooks', ledger: 'books', ledgerClass: 'Books', capability: 'post', grantedCapabilities: ['read'] },
 * );
 * ```
 */
export class WaldeLedgerAccessError extends WaldeUserError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, details);
  }
}
