import { WaldeUserError } from './walde-user-error';

/**
 * Closed union of authentication flow error reasons surfaced to UIs by
 * `walde.auth()`. Each reason maps to a stable English message that a UI may
 * display directly, while raw provider error names and messages travel in
 * `details` (`providerError`, `providerMessage`).
 */
export type WaldeAuthFlowErrorReason =
  | 'invalid-credentials'
  | 'user-not-confirmed'
  | 'password-reset-required'
  | 'code-mismatch'
  | 'code-expired'
  | 'user-exists'
  | 'invalid-password'
  | 'sign-up-disabled'
  | 'challenge-expired'
  | 'session-expired'
  | 'not-signed-in'
  | 'mfa-not-enabled'
  | 'too-many-requests'
  | 'code-delivery-failed'
  | 'invalid-parameter'
  | 'oauth-state-mismatch'
  | 'oauth-denied'
  | 'oauth-exchange-failed';

/**
 * User-actionable authentication flow error returned by `walde.auth()` chains.
 */
export class WaldeAuthFlowError extends WaldeUserError {
  constructor(
    public readonly reason: WaldeAuthFlowErrorReason,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message, details);
    this.name = 'WaldeAuthFlowError';
  }
}
