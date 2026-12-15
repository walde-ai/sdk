import { type Option, type Result, err, none, ok, some } from '@/std';
import {
  WaldeAuthFlowError,
  type WaldeError,
  toWaldeError,
} from '@/sdk/domain/errors';
import {
  STORED_AUTH_SESSION_API_VERSION,
  type StoredAuthSessionV1,
} from '@/sdk/domain/entities/auth/stored-auth-session';
import type { UserPoolConfig } from '@/sdk/domain/entities/auth/user-pool-config';
import { IdTokenUserMapper, type WaldeUser } from '@/sdk/domain/entities/auth/walde-user';
import type { IAuthRefreshLock } from '@/sdk/domain/ports/out/auth-refresh-lock';
import type {
  AuthSessionStoreChangeEvent,
  IAuthSessionStore,
} from '@/sdk/domain/ports/out/auth-session-store';
import type { IClock } from '@/sdk/domain/ports/out/clock';
import type {
  AuthTokensResponse,
  IUserPoolIdentityProvider,
} from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolManifestReader } from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import type {
  AuthenticatedPoolSession,
  IUserPoolSession,
  ResolvedSessionTokens,
} from '@/sdk/domain/ports/out/user-pool-session';

export const AUTH_REFRESH_WINDOW_MS = 5 * 60 * 1000;
const TIMER_NETWORK_RETRY_MS = 30 * 1000;

export type SessionTokenPair = ResolvedSessionTokens;

export interface UserPoolSessionParams {
  readonly poolSelector: string | undefined;
  readonly manifestReader: IUserPoolManifestReader;
  readonly identityProvider: IUserPoolIdentityProvider;
  readonly sessionStore: IAuthSessionStore;
  readonly refreshLock: IAuthRefreshLock;
  readonly clock: IClock;
  readonly userMapper: IdTokenUserMapper;
}

type SessionListener = (user: Option<WaldeUser<string>>) => void;

/**
 * Per-pool session service owning token refresh, the background refresh timer,
 * stale-session cleanup, and `onChange` listener delivery (same-tab and
 * cross-tab).
 */
export class UserPoolSession implements IUserPoolSession {
  private readonly listeners = new Set<SessionListener>();
  private unsubscribeStore: (() => void) | null = null;
  private cancelTimer: (() => void) | null = null;
  private resolvedPoolConfig: UserPoolConfig | null = null;

  constructor(private readonly params: UserPoolSessionParams) {}

  async resolvePoolConfig(): Promise<Result<UserPoolConfig, WaldeError>> {
    const poolResult = await this.params.manifestReader.resolvePool(this.params.poolSelector);
    if (poolResult.isOk()) {
      this.resolvedPoolConfig = poolResult.value;
    }
    return poolResult;
  }

  /**
   * Persists newly issued tokens after sign-in, fires `onChange` listeners via
   * the session store, and returns the decoded `WaldeUser`.
   */
  saveAuthenticatedTokens<P extends string>(params: {
    readonly pool: UserPoolConfig;
    readonly tokens: AuthTokensResponse;
  }): Result<WaldeUser<P>, WaldeError> {
    this.resolvedPoolConfig = params.pool;
    let user: WaldeUser<P>;
    try {
      user = this.params.userMapper.fromIdToken<P>({
        idToken: params.tokens.idToken,
        pool: params.pool,
      });
    } catch (error) {
      return err(toWaldeError(error));
    }

    const stored: StoredAuthSessionV1 = {
      apiVersion: STORED_AUTH_SESSION_API_VERSION,
      userPoolId: params.pool.userPoolId,
      clientId: params.pool.clientId,
      idToken: params.tokens.idToken,
      accessToken: params.tokens.accessToken,
      refreshToken: params.tokens.refreshToken,
      expiresAt: this.params.clock.nowMs() + params.tokens.expiresIn * 1000,
    };

    this.params.sessionStore.write(params.pool.name, stored, {
      poolConfig: params.pool,
      isDefaultPool: params.pool.default,
    });
    return ok(user);
  }

  /**
   * Resolves the current session tokens (`{ idToken, accessToken }`), refreshing
   * inside the lock when expiry is within 5 minutes. Returns `ok(none())` when
   * no session is stored or when the refresh token was rejected (after clearing
   * the stored session and notifying listeners). Network failures keep the
   * stored session and propagate the `WaldeNetworkError`.
   */
  async resolveTokens(): Promise<Result<Option<SessionTokenPair>, WaldeError>> {
    const resolved = await this.resolveStoredSession({ rejectAsError: false });
    if (resolved.isErr()) {
      return err(resolved.error);
    }
    if (resolved.value.isNone()) {
      return ok(none());
    }
    const { session } = resolved.value.value;
    return ok(
      some({
        idToken: session.idToken,
        accessToken: session.accessToken,
      }),
    );
  }

  /**
   * Resolves the current signed-in `WaldeUser` (used by `session().resolve()`).
   */
  async resolveUser<P extends string>(): Promise<Result<Option<WaldeUser<P>>, WaldeError>> {
    const resolved = await this.resolveStoredSession({ rejectAsError: false });
    if (resolved.isErr()) {
      return err(resolved.error);
    }
    if (resolved.value.isNone()) {
      return ok(none());
    }
    const { pool, session } = resolved.value.value;
    try {
      const user = this.params.userMapper.fromIdToken<P>({
        idToken: session.idToken,
        pool,
      });
      return ok(some(user));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }

  /**
   * Resolves a fresh session for operations that require an authenticated user
   * (`changePassword`, `mfa().setup()`, `mfa().enable()`, `mfa().disable()`).
   * Returns `not-signed-in` when no session is stored and `session-expired` when
   * a stored session's refresh token was rejected.
   */
  async requireAuthenticatedSession(): Promise<Result<AuthenticatedPoolSession, WaldeError>> {
    const resolved = await this.resolveStoredSession({ rejectAsError: true });
    if (resolved.isErr()) {
      return err(resolved.error);
    }
    if (resolved.value.isNone()) {
      return err(
        new WaldeAuthFlowError('not-signed-in', 'No active session. Please sign in first.'),
      );
    }
    return ok(resolved.value.value);
  }

  /**
   * Revokes the current refresh token (if a session exists), always clears the
   * stored session and fires listeners even when revocation fails on the
   * network, and returns the network error if revocation failed.
   */
  async signOut(): Promise<Result<undefined, WaldeError>> {
    const poolResult = await this.resolvePoolConfig();
    if (poolResult.isErr()) {
      return err(poolResult.error);
    }
    const pool = poolResult.value;
    const stored = this.readMatchingSession(pool);
    if (stored === null) {
      return ok(undefined);
    }

    const revokeResult = await this.params.identityProvider.revokeToken({
      pool,
      refreshToken: stored.refreshToken,
    });

    this.params.sessionStore.clear(pool.name, {
      poolConfig: pool,
      isDefaultPool: pool.default,
    });

    if (revokeResult.isErr()) {
      return err(revokeResult.error);
    }
    return ok(undefined);
  }

  /**
   * Registers an `onChange` listener. Never fires on registration. Arms the
   * background refresh timer while at least one listener is registered and
   * cancels it when the last listener unsubscribes.
   */
  onChange<P extends string>(listener: (user: Option<WaldeUser<P>>) => void): () => void {
    const typedListener = listener as unknown as SessionListener;
    const wasEmpty = this.listeners.size === 0;
    this.listeners.add(typedListener);

    if (wasEmpty) {
      this.unsubscribeStore = this.params.sessionStore.subscribe((event) => {
        this.handleStoreChange(event);
      });
      this.armTimerIfPossible();
    }

    return (): void => {
      this.listeners.delete(typedListener);
      if (this.listeners.size === 0) {
        this.clearTimer();
        if (this.unsubscribeStore !== null) {
          this.unsubscribeStore();
          this.unsubscribeStore = null;
        }
      }
    };
  }

  private async resolveStoredSession(options: {
    readonly rejectAsError: boolean;
  }): Promise<
    Result<Option<{ readonly pool: UserPoolConfig; readonly session: StoredAuthSessionV1 }>, WaldeError>
  > {
    const poolResult = await this.resolvePoolConfig();
    if (poolResult.isErr()) {
      return err(poolResult.error);
    }
    const pool = poolResult.value;
    const stored = this.readMatchingSession(pool);
    if (stored === null) {
      return ok(none());
    }

    if (!this.needsRefresh(stored)) {
      return ok(some({ pool, session: stored }));
    }

    const lockName = `walde.auth.${pool.name}.refresh`;
    return await this.params.refreshLock.run(lockName, async () => {
      const current = this.readMatchingSession(pool);
      if (current === null) {
        return ok(none());
      }
      if (!this.needsRefresh(current)) {
        return ok(some({ pool, session: current }));
      }

      const refreshed = await this.params.identityProvider.refreshTokens({
        pool,
        refreshToken: current.refreshToken,
      });

      if (refreshed.isErr()) {
        const error = refreshed.error;
        if (error instanceof WaldeAuthFlowError && error.reason === 'session-expired') {
          this.params.sessionStore.clear(pool.name, {
            poolConfig: pool,
            isDefaultPool: pool.default,
          });
          if (options.rejectAsError) {
            return err(error);
          }
          return ok(none());
        }
        return err(error);
      }

      const nextSession: StoredAuthSessionV1 = {
        apiVersion: STORED_AUTH_SESSION_API_VERSION,
        userPoolId: pool.userPoolId,
        clientId: pool.clientId,
        idToken: refreshed.value.idToken,
        accessToken: refreshed.value.accessToken,
        refreshToken: current.refreshToken,
        expiresAt: this.params.clock.nowMs() + refreshed.value.expiresIn * 1000,
      };
      this.params.sessionStore.write(pool.name, nextSession, {
        poolConfig: pool,
        isDefaultPool: pool.default,
      });
      return ok(some({ pool, session: nextSession }));
    });
  }

  private readMatchingSession(pool: UserPoolConfig): StoredAuthSessionV1 | null {
    const stored = this.params.sessionStore.read(pool.name);
    if (stored === null) {
      return null;
    }
    if (stored.userPoolId !== pool.userPoolId || stored.clientId !== pool.clientId) {
      this.params.sessionStore.clear(pool.name, {
        poolConfig: pool,
        isDefaultPool: pool.default,
      });
      return null;
    }
    return stored;
  }

  private needsRefresh(session: StoredAuthSessionV1): boolean {
    return session.expiresAt - this.params.clock.nowMs() <= AUTH_REFRESH_WINDOW_MS;
  }

  private peekPoolConfig(): UserPoolConfig | null {
    if (this.resolvedPoolConfig !== null) {
      return this.resolvedPoolConfig;
    }
    const manifest = this.params.manifestReader.peekManifest();
    if (manifest === null) {
      return null;
    }
    if (this.params.poolSelector === undefined) {
      const defaultPool = manifest.pools.find((pool) => pool.default) ?? null;
      this.resolvedPoolConfig = defaultPool;
      return defaultPool;
    }
    const namedPool = manifest.pools.find((pool) => pool.name === this.params.poolSelector) ?? null;
    this.resolvedPoolConfig = namedPool;
    return namedPool;
  }

  private handleStoreChange(event: AuthSessionStoreChangeEvent): void {
    if (this.listeners.size === 0) {
      return;
    }

    const knownPool = this.peekPoolConfig();
    if (event.pool === '*') {
      this.clearTimer();
      this.notifyListeners(none());
      return;
    }

    // Fast synchronous path: named selector matches directly, or default selector
    // receives an in-memory hint (or already resolved default pool).
    if (this.params.poolSelector !== undefined) {
      if (event.pool !== this.params.poolSelector) {
        return;
      }
      const config = knownPool ?? event.poolConfig ?? null;
      if (config !== null) {
        this.applyChangeWithPoolConfig(config, event.session);
        return;
      }
      void this.resolvePoolAndApplyChange(event.pool, event.session);
      return;
    }

    // Default pool selector (`poolSelector === undefined`).
    if (knownPool !== null) {
      if (event.pool !== knownPool.name) {
        return;
      }
      this.applyChangeWithPoolConfig(knownPool, event.session);
      return;
    }

    if (event.isDefaultPool === true && event.poolConfig !== undefined) {
      this.resolvedPoolConfig = event.poolConfig;
      this.applyChangeWithPoolConfig(event.poolConfig, event.session);
      return;
    }

    if (event.isDefaultPool === true && event.session === null) {
      this.clearTimer();
      this.notifyListeners(none());
      return;
    }

    if (event.isDefaultPool === false) {
      return;
    }

    // Cross-tab event before this instance ever loaded the manifest: resolve async.
    void this.resolvePoolAndApplyChange(event.pool, event.session);
  }

  private async resolvePoolAndApplyChange(
    eventPoolName: string,
    session: StoredAuthSessionV1 | null,
  ): Promise<void> {
    const poolResult = await this.resolvePoolConfig();
    if (poolResult.isErr() || this.listeners.size === 0) {
      return;
    }
    const pool = poolResult.value;
    if (pool.name !== eventPoolName) {
      return;
    }
    this.applyChangeWithPoolConfig(pool, session);
  }

  private applyChangeWithPoolConfig(
    pool: UserPoolConfig,
    session: StoredAuthSessionV1 | null,
  ): void {
    if (
      session === null ||
      session.userPoolId !== pool.userPoolId ||
      session.clientId !== pool.clientId
    ) {
      this.clearTimer();
      this.notifyListeners(none());
      return;
    }

    let user: WaldeUser<string>;
    try {
      user = this.params.userMapper.fromIdToken<string>({
        idToken: session.idToken,
        pool,
      });
    } catch {
      this.clearTimer();
      this.notifyListeners(none());
      return;
    }

    this.scheduleTimerForSession(session);
    this.notifyListeners(some(user));
  }

  private notifyListeners(user: Option<WaldeUser<string>>): void {
    for (const listener of [...this.listeners]) {
      listener(user);
    }
  }

  private armTimerIfPossible(): void {
    const pool = this.peekPoolConfig();
    if (pool !== null) {
      const stored = this.readMatchingSession(pool);
      if (stored !== null) {
        this.scheduleTimerForSession(stored);
      }
      return;
    }

    void this.armTimerFromManifest();
  }

  private async armTimerFromManifest(): Promise<void> {
    const poolResult = await this.resolvePoolConfig();
    if (poolResult.isErr() || this.listeners.size === 0 || this.cancelTimer !== null) {
      return;
    }
    const stored = this.readMatchingSession(poolResult.value);
    if (stored !== null) {
      this.scheduleTimerForSession(stored);
    }
  }

  private scheduleTimerForSession(session: StoredAuthSessionV1): void {
    this.clearTimer();
    if (this.listeners.size === 0) {
      return;
    }
    const delayMs = Math.max(0, session.expiresAt - AUTH_REFRESH_WINDOW_MS - this.params.clock.nowMs());
    this.cancelTimer = this.params.clock.schedule(() => {
      this.cancelTimer = null;
      void this.runScheduledRefresh();
    }, delayMs);
  }

  private async runScheduledRefresh(): Promise<void> {
    if (this.listeners.size === 0) {
      return;
    }
    const result = await this.resolveStoredSession({ rejectAsError: false });
    if (this.listeners.size === 0) {
      return;
    }
    if (result.isErr()) {
      // Transient network error: keep stored session and retry after backoff.
      this.clearTimer();
      this.cancelTimer = this.params.clock.schedule(() => {
        this.cancelTimer = null;
        void this.runScheduledRefresh();
      }, TIMER_NETWORK_RETRY_MS);
      return;
    }
    if (result.value.isSome() && this.cancelTimer === null) {
      // Refresh skipped because another tab already refreshed before we acquired
      // the lock: reschedule against the current session's expiresAt.
      this.scheduleTimerForSession(result.value.value.session);
    }
  }

  private clearTimer(): void {
    if (this.cancelTimer !== null) {
      this.cancelTimer();
      this.cancelTimer = null;
    }
  }
}
