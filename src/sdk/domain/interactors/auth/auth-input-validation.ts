import { type Result, err, ok } from '@/std';
import { userPoolUsername } from '@/sdk/domain/entities/user-pool';
import { WaldeUsageError } from '@/sdk/domain/errors';

/**
 * Validates that an auth user selector carries only `{ email }` with a
 * non-empty string and returns the lowercased Cognito username (locale-independent
 * lowercase, no trimming).
 */
export function validateUserEmailIdentity(identity: unknown): Result<string, WaldeUsageError> {
  if (identity === null || typeof identity !== 'object' || Array.isArray(identity)) {
    return err(new WaldeUsageError('auth.user(...) requires an object of shape { email: string }.'));
  }
  const record = identity as Record<string, unknown>;
  const unknownKeys = Object.keys(record).filter((key) => key !== 'email');
  if (unknownKeys.length > 0) {
    return err(
      new WaldeUsageError(
        `auth.user(...) accepts only { email }; unknown property "${unknownKeys[0]}".`,
        { unknownKey: unknownKeys[0] },
      ),
    );
  }
  const email = record['email'];
  if (typeof email !== 'string' || email.length === 0) {
    return err(new WaldeUsageError('auth.user({ email }) requires a non-empty email string.'));
  }
  return ok(userPoolUsername(email));
}

export function validateRequiredCarrier(
  value: unknown,
  carrierName: string,
  verbName: string,
): Result<string, WaldeUsageError> {
  if (typeof value !== 'string' || value.length === 0) {
    return err(
      new WaldeUsageError(
        `${verbName}() requires .${carrierName}(...) to be provided before calling .${verbName}().`,
        { missingCarrier: carrierName, verb: verbName },
      ),
    );
  }
  return ok(value);
}

/**
 * Validates the optional self-sign-up profile `{ name }`. Rejects any key other
 * than `name` (custom attributes are admin-only and cannot be sent from the
 * browser).
 */
export function validateSignUpProfile(profile: unknown): Result<string | undefined, WaldeUsageError> {
  if (profile === undefined) {
    return ok(undefined);
  }
  if (profile === null || typeof profile !== 'object' || Array.isArray(profile)) {
    return err(new WaldeUsageError('profile(...) requires an object of shape { name: string }.'));
  }
  const record = profile as Record<string, unknown>;
  const unknownKeys = Object.keys(record).filter((key) => key !== 'name');
  if (unknownKeys.length > 0) {
    return err(
      new WaldeUsageError(
        `profile(...) accepts only { name }; unknown property "${unknownKeys[0]}". Custom attributes are admin-only and cannot be written from the browser.`,
        { unknownKey: unknownKeys[0] },
      ),
    );
  }
  const name = record['name'];
  if (typeof name !== 'string' || name.length === 0) {
    return err(new WaldeUsageError('profile({ name }) requires a non-empty name string.'));
  }
  return ok(name);
}
