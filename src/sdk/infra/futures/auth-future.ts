import { Future, type Result, err } from '@/std';
import { type WaldeError, WaldeUsageError } from '@/sdk/domain/errors';
import type { DefaultUserPoolName } from '@/sdk/domain/entities/user-pool-auth-types';
import type { AuthDependencies } from './auth-dependencies';
import { AuthSessionFuture } from './auth-session-future';
import { type AuthUserFuture, createAuthUserFuture } from './auth-user-future';

/**
 * Navigation future returned by `walde.auth()` (default pool) or
 * `walde.auth('staff')` (named pool). Exposes `user({ email })` and `session()`.
 */
export class AuthFuture<P extends string = DefaultUserPoolName> extends Future<never, never> {
  constructor(
    private readonly deps: AuthDependencies,
    private readonly poolSelector: string | undefined,
  ) {
    super({ parent: undefined as never });
  }

  user(identity: { readonly email: string }): AuthUserFuture<P, never> {
    return createAuthUserFuture<P>({
      deps: this.deps,
      poolSelector: this.poolSelector,
      identity,
    });
  }

  session(): AuthSessionFuture<P> {
    return new AuthSessionFuture<P>(this.deps, this.poolSelector);
  }

  async resolve(): Promise<Result<never, WaldeError>> {
    return err(
      new WaldeUsageError(
        'AuthFuture is a navigation future and cannot be resolved directly. Call .user({ email }) or .session().',
      ),
    );
  }
}
