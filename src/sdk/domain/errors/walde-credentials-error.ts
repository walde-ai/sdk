import type { CredentialsFailureCode } from '@/sdk/domain/entities/credentials-failure';
import { WaldeAuthenticationError } from './walde-authentication-error';

/**
 * A `WaldeAuthenticationError` of which the SDK knows the kind, for the code
 * of a failed `admin.credentials()` step. It stays inside the SDK: a caller
 * sees a `WaldeAuthenticationError`, or the code.
 */
export class WaldeCredentialsError extends WaldeAuthenticationError {
  constructor(public readonly code: Exclude<CredentialsFailureCode, 'other'>, message: string) {
    super(message);
  }
}
