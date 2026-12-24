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
  AuthSessionWriteContext,
  IAuthSessionStore,
} from '@/sdk/domain/ports/out/auth-session-store';
import type { IClock } from '@/sdk/domain/ports/out/clock';
import type {
  AuthTokensResponse,
  IUserPoolIdentityProvider,
} from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolManifestReader } from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import {
  ANY_TOKEN_AGE_MS,
  type AuthenticatedPoolSession,
  type IUserPoolSession,
  type ResolveTokensOptions,
  type ResolvedSessionTokens,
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

/** What a sign-out took off the device. */
interface RemovedSession {
  /** The session that was stored, whose refresh token is still to be revoked. */
  readonly session: StoredAuthSessionV1 | null;
  /** The error of a storage that refused, or of a listener that threw. */
  readonly failure: WaldeError | null;
}

function isIssuedBy(session: StoredAuthSessionV1, pool: UserPoolConfig): boolean {
  return session.userPoolId === pool.userPoolId && session.clientId === pool.clientId;
}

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
  /** The recorded default pool when the first listener subscribed, for a sign-out in another tab. */
  private defaultPoolAtSubscribe: string | null = null;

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
   * inside the lock when expiry is within 5 minutes or the ID token was issued
   * longer than `maxAgeMs` ago. Returns `ok(none())` when
   * no session is stored or when the refresh token was rejected (after clearing
   * the stored session and notifying listeners). Network failures keep the
   * stored session and propagate the `WaldeNetworkError`, except to a caller
   * that set an age: it gets the stored token while that is valid.
   */
  async resolveTokens(options: ResolveTokensOptions): Promise<Result<Option<SessionTokenPair>, WaldeError>> {
    const resolved = await this.resolveStoredSession({ rejectAsError: false, maxAgeMs: options.maxAgeMs });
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
    const resolved = await this.resolveStoredSession({ rejectAsError: false, maxAgeMs: ANY_TOKEN_AGE_MS });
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
    const resolved = await this.resolveStoredSession({ rejectAsError: true, maxAgeMs: ANY_TOKEN_AGE_MS });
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
   * Clears the stored session and fires the listeners before it makes any
   * request, then revokes the session's refresh token. No request that fails
   * or hangs keeps the session on the device; its error is returned, and means
   * that the refresh token may still be valid at the identity provider.
   *
   * One session needs the manifest first: the default pool's, stored by an SDK
   * that did not record the pool's name (0.9.1 and before) and not read since.
   * Without a connection nothing names it, so it stays and the error says why.
   */
  async signOut(): Promise<Result<undefined, WaldeError>> {
    const removed: RemovedSession[] = [];
    const knownPoolName = this.knownPoolName();
    if (knownPoolName !== null) {
      removed.push(this.removeSession(knownPoolName));
    }

    const poolResult = await this.resolvePoolConfig();
    if (poolResult.isOk() && poolResult.value.name !== knownPoolName) {
      removed.push(this.removeSession(poolResult.value.name));
    }

    let failure = removed.find((entry) => entry.failure !== null)?.failure ?? null;
    if (poolResult.isErr()) {
      return err(failure ?? poolResult.error);
    }
    for (const { session } of removed) {
      if (session === null) {
        continue;
      }
      const revoked = await this.revoke(session);
      if (revoked.isErr()) {
        failure = failure ?? revoked.error;
      }
    }
    return failure === null ? ok(undefined) : err(failure);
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
      this.defaultPoolAtSubscribe = this.params.sessionStore.readDefaultPool();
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
    readonly maxAgeMs: number;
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

    if (!this.needsRefresh(stored) && !this.isOlderThan(stored, options.maxAgeMs)) {
      return ok(some({ pool, session: stored }));
    }

    const lockName = `walde.auth.${pool.name}.refresh`;
    return await this.params.refreshLock.run(lockName, async () => {
      const current = this.readMatchingSession(pool);
      if (current === null) {
        return ok(none());
      }
      // A token that changed while this waited for the lock was refreshed by another caller.
      const refreshedMeanwhile = current.idToken !== stored.idToken;
      if (!this.needsRefresh(current) && (refreshedMeanwhile || !this.isOlderThan(current, options.maxAgeMs))) {
        return ok(some({ pool, session: current }));
      }

      const refreshed = await this.params.identityProvider.refreshTokens({
        pool,
        refreshToken: current.refreshToken,
      });

      // The stored session may have changed while the request was in flight:
      // a sign-out or a sign-in, here or in another tab, does not wait for it.
      const latest = this.readMatchingSession(pool);
      if (latest !== null && latest.refreshToken !== current.refreshToken) {
        return ok(some({ pool, session: latest }));
      }

      if (refreshed.isErr()) {
        const error = refreshed.error;
        if (error instanceof WaldeAuthFlowError && error.reason === 'session-expired') {
          if (latest !== null) {
            this.params.sessionStore.clear(pool.name, {
              poolConfig: pool,
              isDefaultPool: pool.default,
            });
          }
          if (options.rejectAsError) {
            return err(error);
          }
          return ok(none());
        }
        if (latest !== null && options.maxAgeMs !== ANY_TOKEN_AGE_MS && latest.expiresAt > this.params.clock.nowMs()) {
          return ok(some({ pool, session: latest }));
        }
        return err(error);
      }
      if (latest === null) {
        // Storing the refreshed tokens would undo the sign-out.
        return ok(none());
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
    if (!isIssuedBy(stored, pool)) {
      this.params.sessionStore.clear(pool.name, {
        poolConfig: pool,
        isDefaultPool: pool.default,
      });
      return null;
    }
    // A session of 0.9.1 comes without this record, and a site can change its default pool.
    this.params.sessionStore.recordDefaultPool(pool.name, pool.default);
    return stored;
  }

  /** The pool this session belongs to, as far as it is known without a request. */
  private knownPoolName(): string | null {
    if (this.params.poolSelector !== undefined) {
      return this.params.poolSelector;
    }
    return this.peekPoolConfig()?.name ?? this.params.sessionStore.readDefaultPool();
  }

  /**
   * Takes the pool's session off the device. It never throws, so that a
   * storage that refuses the removal, or a listener that fails, does not keep
   * the refresh token from being revoked.
   */
  private removeSession(poolName: string): RemovedSession {
    let session: StoredAuthSessionV1 | null = null;
    let failure: WaldeError | null = null;
    try {
      session = this.params.sessionStore.read(poolName);
    } catch (error) {
      failure = toWaldeError(error);
    }
    if (session === null && failure === null) {
      // The record stays behind when the app, or an older SDK, removes the session's item itself.
      this.params.sessionStore.recordDefaultPool(poolName, false);
      return { session, failure };
    }
    try {
      this.params.sessionStore.clear(poolName, this.removalContext(poolName));
    } catch (error) {
      failure = failure ?? toWaldeError(error);
    }
    return { session, failure };
  }

  /** What the listeners of a removed session can be told about its pool without the manifest. */
  private removalContext(poolName: string): AuthSessionWriteContext {
    const pool = this.peekPoolConfig();
    if (pool !== null && pool.name === poolName) {
      return { poolConfig: pool, isDefaultPool: pool.default };
    }
    if (this.params.sessionStore.readDefaultPool() === poolName) {
      return { isDefaultPool: true };
    }
    return {};
  }

  /** Revokes the session at the pool that issued it. */
  private async revoke(session: StoredAuthSessionV1): Promise<Result<undefined, WaldeError>> {
    const manifestResult = await this.params.manifestReader.read();
    if (manifestResult.isErr()) {
      return err(manifestResult.error);
    }
    const issuer = manifestResult.value.pools.find((pool) => isIssuedBy(session, pool));
    if (issuer === undefined) {
      return ok(undefined); // The site replaced or removed that pool: there is nowhere to revoke it.
    }
    return await this.params.identityProvider.revokeToken({
      pool: issuer,
      refreshToken: session.refreshToken,
    });
  }

  private needsRefresh(session: StoredAuthSessionV1): boolean {
    return session.expiresAt - this.params.clock.nowMs() <= AUTH_REFRESH_WINDOW_MS;
  }

  /**
   * Whether the ID token was issued longer than `maxAgeMs` ago. The moment it
   * was issued is `expiresAt` less the token's own lifetime, both of this
   * device's clock, so a clock that is wrong does not matter. A token that
   * does not tell its lifetime counts as old.
   */
  private isOlderThan(session: StoredAuthSessionV1, maxAgeMs: number): boolean {
    if (maxAgeMs === ANY_TOKEN_AGE_MS) {
      return false;
    }
    let claims: Readonly<Record<string, unknown>>;
    try {
      claims = this.params.userMapper.decodeClaims(session.idToken);
    } catch {
      return true;
    }
    const { iat, exp } = claims;
    if (typeof iat !== 'number' || typeof exp !== 'number') {
      return true;
    }
    const issuedAt = session.expiresAt - (exp - iat) * 1000;
    return this.params.clock.nowMs() - issuedAt > maxAgeMs;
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
      this.applySignedOut();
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
      if (event.session === null) {
        this.applySignedOut(); // Needs no pool config, which a tab without a connection cannot read.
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

    if (event.isDefaultPool === false) {
      return;
    }

    if (
      event.session === null &&
      (event.isDefaultPool === true || event.pool === this.defaultPoolAtSubscribe)
    ) {
      this.applySignedOut();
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
    if (session === null || !isIssuedBy(session, pool)) {
      this.applySignedOut();
      return;
    }

    let user: WaldeUser<string>;
    try {
      user = this.params.userMapper.fromIdToken<string>({
        idToken: session.idToken,
        pool,
      });
    } catch {
      this.applySignedOut();
      return;
    }

    this.scheduleTimerForSession(session);
    this.notifyListeners(some(user));
  }

  private applySignedOut(): void {
    this.clearTimer();
    this.notifyListeners(none());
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
    const result = await this.resolveStoredSession({ rejectAsError: false, maxAgeMs: ANY_TOKEN_AGE_MS });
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
