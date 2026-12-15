import type { Future, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { DefaultUserPoolName } from '../user-pool-auth-types';
import type { WaldeUser } from './walde-user';

/**
 * Terminal future returned by every auth verb. Resolves to a `Result` whose
 * error side is always a `WaldeError`.
 */
export interface AuthResolvableFuture<T> extends Future<T, never> {
  resolve(): Promise<Result<T, WaldeError>>;
}

export interface NewPasswordChallengeFuture<P extends string = DefaultUserPoolName> {
  set(): AuthResolvableFuture<WaldeSignInOutcome<P>>;
}

export interface MfaCodeChallengeFuture<P extends string = DefaultUserPoolName> {
  confirm(): AuthResolvableFuture<WaldeSignInOutcome<P>>;
}

export interface MfaSetupCodeChallengeFuture<P extends string = DefaultUserPoolName> {
  verify(): AuthResolvableFuture<WaldeSignInOutcome<P>>;
}

/**
 * Discriminated union returned by `signIn()` and by every challenge answer.
 * Challenge session tokens and `USER_ID_FOR_SRP` are held internally by the
 * bound closures and are never exposed on the outcome object.
 */
export type WaldeSignInOutcome<P extends string = DefaultUserPoolName> =
  | {
      readonly status: 'signed-in';
      readonly user: WaldeUser<P>;
    }
  | {
      readonly status: 'new-password-required';
      password(next: string): NewPasswordChallengeFuture<P>;
    }
  | {
      readonly status: 'mfa-required';
      code(totp: string): MfaCodeChallengeFuture<P>;
    }
  | {
      readonly status: 'mfa-setup-required';
      readonly secret: string;
      readonly uri: string;
      code(totp: string): MfaSetupCodeChallengeFuture<P>;
    };

/**
 * Builds an RFC-compliant `otpauth://totp/...` provisioning URI for QR display.
 * `<label>` is the site origin's host and `<identifier>` is the lowercased email.
 */
export function buildTotpProvisioningUri(params: {
  readonly siteOrigin: string;
  readonly identifier: string;
  readonly secret: string;
}): string {
  const host = extractOriginHost(params.siteOrigin);
  const encodedLabel = encodeURIComponent(host);
  const encodedIdentifier = params.identifier.replace(/[^A-Za-z0-9@._+-]/g, (char) => encodeURIComponent(char));
  const encodedSecret = encodeURIComponent(params.secret);
  return `otpauth://totp/${encodedLabel}:${encodedIdentifier}?secret=${encodedSecret}&issuer=${encodedLabel}`;
}

function extractOriginHost(siteOrigin: string): string {
  try {
    return new URL(siteOrigin).host;
  } catch {
    return siteOrigin.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  }
}
