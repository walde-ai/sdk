import { Future, type Result, err, ok } from '@/std';
import { type WaldeError, WaldeUsageError } from '@/sdk/domain/errors';
import type { DefaultUserPoolName } from '@/sdk/domain/entities/user-pool-auth-types';
import type { CompletedGoogleSignIn } from '@/sdk/domain/interactors/auth/complete-google-sign-in';
import type { AuthDependencies } from './auth-dependencies';

export interface GoogleSignInOptions {
  /** The same-origin path to return to once signed in; `/` when omitted. */
  readonly redirect?: string;
}

/**
 * Starts a Google sign-in when resolved: stores the PKCE transaction and
 * navigates the page to the pool's authorize endpoint. Resolves to an error
 * only when it does not navigate.
 */
export class GoogleSignInFuture extends Future<undefined, never> {
  constructor(
    private readonly deps: AuthDependencies,
    private readonly poolSelector: string | undefined,
    private readonly redirect: unknown,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<undefined, WaldeError>> {
    return await this.deps.startGoogleSignIn.execute({
      poolSelector: this.poolSelector,
      redirect: this.redirect,
    });
  }
}

/**
 * Completes a Google sign-in on the pool's callback route when resolved, and
 * resolves to the signed-in user and the redirect given to `signIn`.
 */
export class GoogleCompleteSignInFuture<P extends string = DefaultUserPoolName> extends Future<
  CompletedGoogleSignIn<P>,
  never
> {
  constructor(
    private readonly deps: AuthDependencies,
    private readonly poolSelector: string | undefined,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<CompletedGoogleSignIn<P>, WaldeError>> {
    return await this.deps.completeGoogleSignIn.execute<P>({ poolSelector: this.poolSelector });
  }
}

/** Resolves whether the pool's manifest entry carries a Google `federation` entry. */
export class GoogleAvailableFuture extends Future<boolean, never> {
  constructor(
    private readonly deps: AuthDependencies,
    private readonly poolSelector: string | undefined,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<boolean, WaldeError>> {
    const pool = await this.deps.manifestReader.resolvePool(this.poolSelector);
    if (pool.isErr()) {
      return err(pool.error);
    }
    return ok((pool.value.federation ?? []).some((entry) => entry.provider === 'google'));
  }
}

/**
 * Navigation future returned by `walde.auth('<pool>').google()`: the Google
 * sign-in of a pool whose user-pools manifest entry carries a Google
 * `federation` entry.
 */
export class GoogleAuthFuture<P extends string = DefaultUserPoolName> extends Future<never, never> {
  constructor(
    private readonly deps: AuthDependencies,
    private readonly poolSelector: string | undefined,
  ) {
    super({ parent: undefined as never });
  }

  signIn(options?: GoogleSignInOptions): GoogleSignInFuture {
    return new GoogleSignInFuture(this.deps, this.poolSelector, options?.redirect);
  }

  completeSignIn(): GoogleCompleteSignInFuture<P> {
    return new GoogleCompleteSignInFuture<P>(this.deps, this.poolSelector);
  }

  /**
   * Whether the pool offers Google sign-in: its user-pools manifest entry
   * carries a Google `federation` entry. Reads the manifest the SDK already
   * memoizes, so it costs no request after the first.
   */
  available(): GoogleAvailableFuture {
    return new GoogleAvailableFuture(this.deps, this.poolSelector);
  }

  async resolve(): Promise<Result<never, WaldeError>> {
    return err(
      new WaldeUsageError(
        'GoogleAuthFuture is a navigation future and cannot be resolved directly. Call .signIn(), .completeSignIn(), or .available().',
      ),
    );
  }
}
