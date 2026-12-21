import { WaldeUserError } from './walde-user-error';

/**
 * A file store operation no grant of the running handler covers, answered
 * before any request leaves the process. The details are `handler`,
 * `fileStore`, `fileStoreClass`, `capability` and `grantedCapabilities`.
 *
 * @example
 * ```typescript
 * throw new WaldeFilesAccessError(
 *   'The Cloud API handler SaveContract does not grant write on the file store "contracts". Add Contracts.grant().write() to its readonly permissions.',
 *   { handler: 'SaveContract', fileStore: 'contracts', fileStoreClass: 'Contracts', capability: 'write', grantedCapabilities: ['read'] },
 * );
 * ```
 */
export class WaldeFilesAccessError extends WaldeUserError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, details);
  }
}
