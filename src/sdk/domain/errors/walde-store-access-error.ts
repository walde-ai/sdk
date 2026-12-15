import { WaldeUserError } from './walde-user-error';

/**
 * A store operation no grant of the running handler covers. The SDK answers
 * it before any request reaches a table, in the Lambda and under `walde dev`
 * alike, so a missing grant surfaces where the developer writes the handler
 * rather than as an IAM refusal in the deployed function. The details are
 * `handler`, `store`, `storeClass`, `capability` and `grantedCapabilities`.
 *
 * @example
 * ```typescript
 * throw new WaldeStoreAccessError(
 *   'The Cloud API handler LeadForm does not grant write on the store "leads". Add LeadsStore.grant().write() to its readonly permissions.',
 *   { handler: 'LeadForm', store: 'leads', storeClass: 'LeadsStore', capability: 'write', grantedCapabilities: ['read'] },
 * );
 * ```
 */
export class WaldeStoreAccessError extends WaldeUserError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, details);
  }
}
