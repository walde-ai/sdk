import { Future, type Option, type Result, err } from '@/std';
import { type WaldeError, WaldeUsageError } from '@/sdk/domain/errors';
import type { WaldeUser } from '@/sdk/domain/entities/auth/walde-user';
import type { DefaultUserPoolName } from '@/sdk/domain/entities/user-pool-auth-types';
import type { SessionMfaSetupResult } from '@/sdk/domain/interactors/auth/start-session-mfa-setup';
import type { AuthDependencies } from './auth-dependencies';
import { AuthTerminalFuture } from './auth-terminal-future';

export class ChangePasswordFuture extends Future<never, never> {
  constructor(
    private readonly deps: AuthDependencies,
    private readonly poolSelector: string | undefined,
    private readonly current: string,
    private readonly next: string,
  ) {
    super({ parent: undefined as never });
  }

  change(): AuthTerminalFuture<undefined> {
    return new AuthTerminalFuture(async () => {
      return await this.deps.changeSessionPassword.execute({
        poolSelector: this.poolSelector,
        current: this.current,
        next: this.next,
      });
    });
  }

  async resolve(): Promise<Result<never, WaldeError>> {
    return err(
      new WaldeUsageError(
        'ChangePasswordFuture is a carrier future and cannot be resolved directly. Call .change().resolve().',
      ),
    );
  }
}

export class SessionMfaCodeFuture extends Future<never, never> {
  constructor(
    private readonly deps: AuthDependencies,
    private readonly poolSelector: string | undefined,
    private readonly totpCode: string,
  ) {
    super({ parent: undefined as never });
  }

  enable(): AuthTerminalFuture<undefined> {
    return new AuthTerminalFuture(async () => {
      return await this.deps.enableSessionMfa.execute({
        poolSelector: this.poolSelector,
        code: this.totpCode,
      });
    });
  }

  async resolve(): Promise<Result<never, WaldeError>> {
    return err(
      new WaldeUsageError(
        'SessionMfaCodeFuture is a carrier future and cannot be resolved directly. Call .enable().resolve().',
      ),
    );
  }
}

export class SessionMfaFuture extends Future<never, never> {
  constructor(
    private readonly deps: AuthDependencies,
    private readonly poolSelector: string | undefined,
  ) {
    super({ parent: undefined as never });
  }

  setup(): AuthTerminalFuture<SessionMfaSetupResult> {
    return new AuthTerminalFuture(async () => {
      return await this.deps.startSessionMfaSetup.execute({
        poolSelector: this.poolSelector,
      });
    });
  }

  code(totp: string): SessionMfaCodeFuture {
    return new SessionMfaCodeFuture(this.deps, this.poolSelector, totp);
  }

  disable(): AuthTerminalFuture<undefined> {
    return new AuthTerminalFuture(async () => {
      return await this.deps.disableSessionMfa.execute({
        poolSelector: this.poolSelector,
      });
    });
  }

  async resolve(): Promise<Result<never, WaldeError>> {
    return err(
      new WaldeUsageError(
        'SessionMfaFuture is a navigation future and cannot be resolved directly. Call .setup(), .code(...).enable(), or .disable().',
      ),
    );
  }
}

/**
 * Signed-in session future returned by `walde.auth().session()`.
 */
export class AuthSessionFuture<P extends string = DefaultUserPoolName> extends Future<
  Option<WaldeUser<P>>,
  never
> {
  constructor(
    private readonly deps: AuthDependencies,
    private readonly poolSelector: string | undefined,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<Option<WaldeUser<P>>, WaldeError>> {
    return await this.deps.resolveSessionUser.execute<P>({
      poolSelector: this.poolSelector,
    });
  }

  onChange(listener: (user: Option<WaldeUser<P>>) => void): () => void {
    const session = this.deps.sessionRegistry.sessionFor(this.poolSelector);
    return session.onChange<P>(listener);
  }

  password(input: { readonly current: string; readonly next: string }): ChangePasswordFuture {
    return new ChangePasswordFuture(
      this.deps,
      this.poolSelector,
      input?.current,
      input?.next,
    );
  }

  mfa(): SessionMfaFuture {
    return new SessionMfaFuture(this.deps, this.poolSelector);
  }

  /**
   * Signs this device out: removes the stored session and tells the
   * `onChange` listeners first, then revokes the refresh token. A
   * `WaldeNetworkError` says that the revocation got no answer; the session is
   * gone from the device all the same.
   *
   * Two sessions outlast an error: one whose storage refuses the removal, and
   * one that SDK 0.9.1 or earlier stored for the default pool, when nothing
   * has read it with a connection since.
   */
  signOut(): AuthTerminalFuture<undefined> {
    return new AuthTerminalFuture(async () => {
      return await this.deps.signOutSession.execute({
        poolSelector: this.poolSelector,
      });
    });
  }
}
