import { WaldeUserError } from './walde-user-error';

/**
 * A read of the usage of runs that no grant of the task covers. The SDK
 * answers it before any request, and the platform does when the last push of
 * the task had no grant.
 *
 * @example
 * ```typescript
 * throw new WaldeRunUsageAccessError(
 *   'The handler ReadUsage may not read the usage of runs. Add WaldeUsage.grant().read() to its readonly permissions.',
 *   { handler: 'ReadUsage' },
 * );
 * ```
 */
export class WaldeRunUsageAccessError extends WaldeUserError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, details);
    this.name = 'WaldeRunUsageAccessError';
  }
}
