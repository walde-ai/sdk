import { WaldeSystemError } from './walde-system-error';

/**
 * Represents network-related errors in the Walde SDK.
 * 
 * Thrown when network operations fail, such as:
 * - Network connectivity issues: the server could not be reached, or its
 *   answer broke off. `cause` is the error of the transport, and `details`
 *   carries no `statusCode`.
 * - HTTP error responses from the server, with their status in
 *   `details.statusCode`
 * - Failed to parse network response data
 * 
 * This indicates a system-level issue with network communication
 * that is typically outside the user's direct control.
 * 
 * @example
 * ```typescript
 * throw new WaldeNetworkError('HTTP error response', originalError, { statusCode: 500, url: '/api/sites' });
 * ```
 */
export class WaldeNetworkError extends WaldeSystemError {
  constructor(message: string, cause: Error | undefined, details?: Record<string, unknown>) {
    super(message, cause, details);
  }
}
