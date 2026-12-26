import { WaldeUserError } from './walde-user-error';

/**
 * An operation on cases that no grant of the running handler covers,
 * answered before any request leaves the process. A handler that was
 * type-checked never meets it. The details are `handler`, `operation`,
 * `capability` and `grantedCapabilities`.
 *
 * @example
 * ```typescript
 * throw new WaldeCaseAccessError(
 *   'The handler CloseRequest does not grant manage on cases. Add WaldeCases.grant().manage() to its readonly permissions.',
 *   { handler: 'CloseRequest', operation: 'resolve', capability: 'manage', grantedCapabilities: ['read'] },
 * );
 * ```
 */
export class WaldeCaseAccessError extends WaldeUserError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, details);
  }
}
