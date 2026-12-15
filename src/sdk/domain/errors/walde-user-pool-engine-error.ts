import { WaldeSystemError } from './walde-system-error';

/**
 * A user-pool admin engine failed to complete an operation: an IAM refusal,
 * Cognito service failure, or local storage failure. Carries `errorName` (e.g.
 * the AWS exception name) alongside the message and cause.
 */
export class WaldeUserPoolEngineError extends WaldeSystemError {
  constructor(
    public readonly errorName: string,
    message: string,
    cause: Error | undefined,
    details?: Record<string, unknown>,
  ) {
    super(message, cause, { errorName, ...(details ?? {}) });
  }
}
