import { WaldeUserError } from './walde-user-error';

export type WaldeUserPoolUserErrorReason =
  | 'user-not-found'
  | 'user-exists'
  | 'group-not-found';

/**
 * A domain-level failure on a user-pool administration operation: the target
 * user was not found, already exists on invite, or a named group does not
 * exist in Cognito yet.
 */
export class WaldeUserPoolUserError extends WaldeUserError {
  constructor(
    public readonly reason: WaldeUserPoolUserErrorReason,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message, { reason, ...(details ?? {}) });
  }
}
