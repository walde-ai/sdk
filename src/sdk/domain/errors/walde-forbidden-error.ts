import { WaldeUserError } from './walde-user-error';

/**
 * Thrown by a Cloud API handler when an authenticated caller fails a
 * domain-level authorization check (such as record ownership or a stage
 * allowlist). `WaldeApiHandler` maps this error to HTTP 403 with
 * `Forbidden: <message>`.
 */
export class WaldeForbiddenError extends WaldeUserError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, details);
    this.name = 'WaldeForbiddenError';
  }
}
