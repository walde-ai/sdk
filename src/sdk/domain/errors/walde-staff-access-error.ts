import { WaldeUserError } from './walde-user-error';

/**
 * A notification to Walde's staff that no grant of the task covers. The SDK
 * answers it before any request, and the platform does when the last push of
 * the task had no grant.
 *
 * @example
 * ```typescript
 * throw new WaldeStaffAccessError(
 *   "The handler CheckImport may not notify Walde's staff. Add WaldeStaff.grant().notify() to its readonly permissions.",
 *   { handler: 'CheckImport' },
 * );
 * ```
 */
export class WaldeStaffAccessError extends WaldeUserError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, details);
    this.name = 'WaldeStaffAccessError';
  }
}
