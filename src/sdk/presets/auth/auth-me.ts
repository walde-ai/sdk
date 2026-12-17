import type { WaldeIdentityProviderKind } from '@/sdk/domain/entities/identity-provider';

/**
 * What the auth preset's `me` API (`GET /_walde/api/auth-me`) answers: the
 * signed-in user of the preset's pool.
 */
export interface WaldeAuthMe {
  /** The native user's `sub`. */
  readonly id: string;
  /** The lowercased email. */
  readonly email: string;
  readonly emailVerified: boolean;
  /** The user's `name`, or `''` when unset. */
  readonly name: string;
  /** The user's groups, sorted. */
  readonly groups: readonly string[];
  /** The external providers linked to the user; `[]` for a user who never signed in with Google. */
  readonly linkedProviders: readonly WaldeIdentityProviderKind[];
  /** When the user was created, ISO 8601. */
  readonly createdAt: string;
}
