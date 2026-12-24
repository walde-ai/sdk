import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoredAuthSessionV1 } from '@/sdk/domain/entities/auth/stored-auth-session';
import type { UserPoolConfig } from '@/sdk/domain/entities/auth/user-pool-config';
import type { WaldeUser } from '@/sdk/domain/entities/auth/walde-user';
import type { AuthTokensResponse } from './user-pool-identity-provider';

export interface ResolvedSessionTokens {
  readonly idToken: string;
  readonly accessToken: string;
}

/** The `maxAgeMs` of a caller that takes any token that is not about to expire. */
export const ANY_TOKEN_AGE_MS = Number.POSITIVE_INFINITY;

export interface ResolveTokensOptions {
  /**
   * How long ago the ID token may have been issued. An older one is
   * refreshed first; when the refresh fails for a reason that may pass, the
   * stored token is the answer for as long as it is valid.
   */
  readonly maxAgeMs: number;
}

export interface AuthenticatedPoolSession {
  readonly pool: UserPoolConfig;
  readonly session: StoredAuthSessionV1;
}

/**
 * Per-pool session port consumed by domain auth interactors.
 */
export interface IUserPoolSession {
  resolvePoolConfig(): Promise<Result<UserPoolConfig, WaldeError>>;
  saveAuthenticatedTokens<P extends string>(params: {
    readonly pool: UserPoolConfig;
    readonly tokens: AuthTokensResponse;
  }): Result<WaldeUser<P>, WaldeError>;
  resolveTokens(options: ResolveTokensOptions): Promise<Result<Option<ResolvedSessionTokens>, WaldeError>>;
  resolveUser<P extends string>(): Promise<Result<Option<WaldeUser<P>>, WaldeError>>;
  requireAuthenticatedSession(): Promise<Result<AuthenticatedPoolSession, WaldeError>>;
  signOut(): Promise<Result<undefined, WaldeError>>;
  onChange<P extends string>(listener: (user: Option<WaldeUser<P>>) => void): () => void;
}

/**
 * Registry port returning the per-pool session service for a pool selector.
 */
export interface IUserPoolSessionRegistry {
  sessionFor(poolSelector: string | undefined): IUserPoolSession;
}
