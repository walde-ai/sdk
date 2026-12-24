import { describe, expect, it } from 'vitest';

import { type Option, type Result, err, ok } from '@/std';
import { WaldeAuthFlowError, WaldeNetworkError } from '@/sdk/domain/errors';
import { STORED_AUTH_SESSION_API_VERSION } from '@/sdk/domain/entities/auth/stored-auth-session';
import type { UserPoolConfig, UserPoolManifest } from '@/sdk/domain/entities/auth/user-pool-config';
import { IdTokenUserMapper, type WaldeUser } from '@/sdk/domain/entities/auth/walde-user';
import type { IClock } from '@/sdk/domain/ports/out/clock';
import type { IUserPoolIdentityProvider, RefreshedTokensResponse } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolManifestReader } from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import { ANY_TOKEN_AGE_MS } from '@/sdk/domain/ports/out/user-pool-session';
import { InProcessAuthRefreshLock } from '../in-process-auth-refresh-lock';
import {
  LocalStorageAuthSessionStore,
  type StorageEventLike,
  type StorageEventTargetLike,
} from '../local-storage-auth-session-store';
import { AUTH_REFRESH_WINDOW_MS, UserPoolSession } from '../user-pool-session';

function makeFakeJwt(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${header}.${payload}.sig`;
}

class FakeClock implements IClock {
  public currentMs = 1_700_000_000_000;
  public readonly scheduled: Array<{ readonly id: number; readonly fireAt: number; readonly cb: () => void; cancelled: boolean }> = [];
  private nextId = 1;

  nowMs(): number {
    return this.currentMs;
  }

  schedule(callback: () => void, delayMs: number): () => void {
    const entry = {
      id: this.nextId++,
      fireAt: this.currentMs + Math.max(0, delayMs),
      cb: callback,
      cancelled: false,
    };
    this.scheduled.push(entry);
    return (): void => {
      entry.cancelled = true;
    };
  }

  activeTimers(): number {
    return this.scheduled.filter((t) => !t.cancelled).length;
  }

  async advanceBy(ms: number): Promise<void> {
    this.currentMs += ms;
    const due = this.scheduled
      .filter((t) => !t.cancelled && t.fireAt <= this.currentMs)
      .sort((a, b) => a.fireAt - b.fireAt);
    for (const timer of due) {
      timer.cancelled = true;
      timer.cb();
      for (let i = 0; i < 10; i += 1) {
        await Promise.resolve();
      }
    }
  }
}

class FakeStorage implements Storage {
  private readonly map = new Map<string, string>();
  get length(): number { return this.map.size; }
  clear(): void { this.map.clear(); }
  getItem(key: string): string | null { return this.map.get(key) ?? null; }
  key(index: number): string | null { return [...this.map.keys()][index] ?? null; }
  removeItem(key: string): void { this.map.delete(key); }
  setItem(key: string, value: string): void { this.map.set(key, String(value)); }
}

class FakeEventTarget implements StorageEventTargetLike {
  private readonly listeners = new Set<(event: StorageEventLike) => void>();
  addEventListener(_type: 'storage', listener: (event: StorageEventLike) => void): void {
    this.listeners.add(listener);
  }
  removeEventListener(_type: 'storage', listener: (event: StorageEventLike) => void): void {
    this.listeners.delete(listener);
  }
  dispatch(event: StorageEventLike): void {
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }
  listenerCount(): number {
    return this.listeners.size;
  }
}

const POOL: UserPoolConfig = {
  name: 'users',
  default: true,
  userPoolId: 'local_Users',
  clientId: 'clientid1234567890abcdefgh',
  region: 'local',
  endpoint: 'http://localhost:3001/_walde/auth/users',
  attributes: [{ name: 'seats', claim: 'custom:seats', type: 'number', required: false }],
};

function makeManifestReader(pool: UserPoolConfig): IUserPoolManifestReader {
  const manifest: UserPoolManifest = { pools: [pool], apis: {} };
  return {
    async read() { return ok(manifest); },
    async resolvePool(name) {
      if (name === undefined || name === pool.name) {
        return ok(pool);
      }
      return err(new WaldeAuthFlowError('invalid-parameter', `Unknown pool ${name}`));
    },
    peekManifest() { return manifest; },
  };
}

function makeFakeProvider(
  onRefresh: () => Promise<Result<RefreshedTokensResponse, any>>,
): IUserPoolIdentityProvider {
  const unused = async (): Promise<never> => { throw new Error('unused'); };
  return {
    initiateSrpAuth: unused,
    respondToPasswordVerifier: unused,
    respondToNewPassword: unused,
    respondToMfaChallenge: unused,
    respondToMfaSetup: unused,
    refreshTokens: async () => await onRefresh(),
    signUp: unused,
    confirmSignUp: unused,
    resendConfirmationCode: unused,
    forgotPassword: unused,
    confirmForgotPassword: unused,
    changePassword: unused,
    revokeToken: async () => ok(undefined),
    associateSoftwareToken: unused,
    verifySoftwareToken: unused,
    setUserMfaPreference: unused,
  };
}

describe('UserPoolSession', () => {
  it('refreshes on demand only when expiry is within five minutes, using local clock + ExpiresIn', async () => {
    const clock = new FakeClock();
    const storage = new FakeStorage();
    const events = new FakeEventTarget();
    const store = new LocalStorageAuthSessionStore(storage, events);
    let refreshCalls = 0;

    const initialIdToken = makeFakeJwt({
      sub: 'sub-1',
      email: 'ada@example.com',
      email_verified: true,
      'cognito:username': 'ada@example.com',
      'custom:seats': '2',
    });
    const refreshedIdToken = makeFakeJwt({
      sub: 'sub-1',
      email: 'ada@example.com',
      email_verified: true,
      'cognito:username': 'ada@example.com',
      'custom:seats': '5',
    });

    const session = new UserPoolSession({
      poolSelector: undefined,
      manifestReader: makeManifestReader(POOL),
      identityProvider: makeFakeProvider(async () => {
        refreshCalls += 1;
        return ok({
          idToken: refreshedIdToken,
          accessToken: 'access-2',
          expiresIn: 3600,
        });
      }),
      sessionStore: store,
      refreshLock: new InProcessAuthRefreshLock(),
      clock,
      userMapper: new IdTokenUserMapper(),
    });

    session.saveAuthenticatedTokens({
      pool: POOL,
      tokens: {
        idToken: initialIdToken,
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresIn: 3600,
      },
    });

    // 10 minutes before expiry -> no refresh
    clock.currentMs += 50 * 60 * 1000;
    const first = await session.resolveUser();
    expect(first.isOk()).toBe(true);
    expect(refreshCalls).toBe(0);
    expect((first.unwrap().value as any).attributes.seats.value).toBe(2);

    // Exactly 5 minutes before expiry -> refreshes!
    clock.currentMs += 5 * 60 * 1000;
    const second = await session.resolveUser();
    expect(second.isOk()).toBe(true);
    expect(refreshCalls).toBe(1);
    expect((second.unwrap().value as any).attributes.seats.value).toBe(5);
    // Original refresh token is preserved.
    expect(store.read('users')?.refreshToken).toBe('refresh-1');
  });

  it('re-reads inside the lock so concurrent callers refresh only once', async () => {
    const clock = new FakeClock();
    const storage = new FakeStorage();
    const store = new LocalStorageAuthSessionStore(storage, null);
    let refreshCalls = 0;

    let releaseRefresh: (() => void) | null = null;
    const provider = makeFakeProvider(async () => {
      refreshCalls += 1;
      await new Promise<void>((resolve) => {
        releaseRefresh = resolve;
      });
      return ok({
        idToken: makeFakeJwt({ sub: 'sub-1', email: 'ada@example.com', email_verified: true, 'cognito:username': 'ada@example.com' }),
        accessToken: 'fresh-access',
        expiresIn: 3600,
      });
    });

    const session = new UserPoolSession({
      poolSelector: 'users',
      manifestReader: makeManifestReader(POOL),
      identityProvider: provider,
      sessionStore: store,
      refreshLock: new InProcessAuthRefreshLock(),
      clock,
      userMapper: new IdTokenUserMapper(),
    });

    session.saveAuthenticatedTokens({
      pool: POOL,
      tokens: {
        idToken: makeFakeJwt({ sub: 'sub-1', email: 'ada@example.com', email_verified: true, 'cognito:username': 'ada@example.com' }),
        accessToken: 'stale-access',
        refreshToken: 'refresh-1',
        expiresIn: 60, // already inside 5-minute window
      },
    });

    const p1 = session.resolveTokens({ maxAgeMs: ANY_TOKEN_AGE_MS });
    const p2 = session.resolveTokens({ maxAgeMs: ANY_TOKEN_AGE_MS });
    for (let i = 0; i < 10; i += 1) {
      await Promise.resolve();
    }
    expect(releaseRefresh).not.toBeNull();
    releaseRefresh!();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(refreshCalls).toBe(1);
    expect(r1.unwrap().isSome() && r1.unwrap().value.accessToken).toBe('fresh-access');
    expect(r2.unwrap().isSome() && r2.unwrap().value.accessToken).toBe('fresh-access');
  });

  it('runs the background refresh timer only while listeners exist and cancels on last unsubscribe', async () => {
    const clock = new FakeClock();
    const storage = new FakeStorage();
    const events = new FakeEventTarget();
    const store = new LocalStorageAuthSessionStore(storage, events);
    let refreshCalls = 0;

    const idToken1 = makeFakeJwt({ sub: 'sub-1', email: 'ada@example.com', email_verified: true, 'cognito:username': 'ada@example.com' });
    const idToken2 = makeFakeJwt({ sub: 'sub-1', email: 'ada@example.com', email_verified: true, 'cognito:username': 'ada@example.com', name: 'Refreshed Ada' });

    const session = new UserPoolSession({
      poolSelector: undefined,
      manifestReader: makeManifestReader(POOL),
      identityProvider: makeFakeProvider(async () => {
        refreshCalls += 1;
        return ok({ idToken: idToken2, accessToken: 'access-2', expiresIn: 3600 });
      }),
      sessionStore: store,
      refreshLock: new InProcessAuthRefreshLock(),
      clock,
      userMapper: new IdTokenUserMapper(),
    });

    session.saveAuthenticatedTokens({
      pool: POOL,
      tokens: { idToken: idToken1, accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 3600 },
    });

    // No listener -> no timer
    expect(clock.activeTimers()).toBe(0);

    const observed: Array<Option<WaldeUser<string>>> = [];
    const unsubscribe = session.onChange((user) => {
      observed.push(user);
    });
    // Does not fire on registration, and arms the timer at expiresAt - 5 min
    expect(observed).toHaveLength(0);
    expect(clock.activeTimers()).toBe(1);

    // Advance to 55 minutes (5 minutes before expiry)
    await clock.advanceBy(3600 * 1000 - AUTH_REFRESH_WINDOW_MS);
    expect(refreshCalls).toBe(1);
    expect(observed).toHaveLength(1);
    expect(observed[0].isSome()).toBe(true);
    if (observed[0].isSome()) {
      expect(observed[0].value.name.isSome() && observed[0].value.name.value).toBe('Refreshed Ada');
    }
    // Rescheduled for the refreshed session
    expect(clock.activeTimers()).toBe(1);

    unsubscribe();
    expect(clock.activeTimers()).toBe(0);
    expect(events.listenerCount()).toBe(0);
  });

  it('delivers cross-tab updates via storage events and cross-instance updates in the same tab', async () => {
    const clock = new FakeClock();
    const storage = new FakeStorage();
    const events = new FakeEventTarget();
    const storeA = new LocalStorageAuthSessionStore(storage, events);
    const storeB = new LocalStorageAuthSessionStore(storage, events);

    const sessionA = new UserPoolSession({
      poolSelector: undefined,
      manifestReader: makeManifestReader(POOL),
      identityProvider: makeFakeProvider(async () => err(new WaldeAuthFlowError('session-expired', 'expired'))),
      sessionStore: storeA,
      refreshLock: new InProcessAuthRefreshLock(),
      clock,
      userMapper: new IdTokenUserMapper(),
    });
    const sessionB = new UserPoolSession({
      poolSelector: undefined,
      manifestReader: makeManifestReader(POOL),
      identityProvider: makeFakeProvider(async () => err(new WaldeAuthFlowError('session-expired', 'expired'))),
      sessionStore: storeB,
      refreshLock: new InProcessAuthRefreshLock(),
      clock,
      userMapper: new IdTokenUserMapper(),
    });

    const seenByB: Array<Option<WaldeUser<string>>> = [];
    const unsubB = sessionB.onChange((user) => {
      seenByB.push(user);
    });

    // 1. Same-tab cross-instance write: A signs in -> B notified synchronously!
    const idToken = makeFakeJwt({ sub: 'sub-1', email: 'ada@example.com', email_verified: true, 'cognito:username': 'ada@example.com' });
    sessionA.saveAuthenticatedTokens({
      pool: POOL,
      tokens: { idToken, accessToken: 'a1', refreshToken: 'r1', expiresIn: 3600 },
    });
    expect(seenByB).toHaveLength(1);
    expect(seenByB[0].isSome() && seenByB[0].value.email).toBe('ada@example.com');

    // 2. Cross-tab storage event clears the session -> B receives none()
    events.dispatch({
      key: 'walde.auth.users',
      newValue: null,
      storageArea: storage,
    });
    expect(seenByB).toHaveLength(2);
    expect(seenByB[1].isNone()).toBe(true);

    unsubB();
  });

  it('removes corrupt, unknown-version, and mismatched userPoolId/clientId sessions, and keeps stored session on network error', async () => {
    const clock = new FakeClock();
    const storage = new FakeStorage();
    const store = new LocalStorageAuthSessionStore(storage, null);

    // Corrupt JSON
    storage.setItem('walde.auth.users', '{not-json');
    expect(store.read('users')).toBeNull();
    expect(storage.getItem('walde.auth.users')).toBeNull();

    // Unknown apiVersion
    storage.setItem(
      'walde.auth.users',
      JSON.stringify({
        apiVersion: '2025-01-01',
        userPoolId: POOL.userPoolId,
        clientId: POOL.clientId,
        idToken: 'a.b.c',
        accessToken: 'a.b.c',
        refreshToken: 'r',
        expiresAt: clock.nowMs() + 999_999,
      }),
    );
    expect(store.read('users')).toBeNull();
    expect(storage.getItem('walde.auth.users')).toBeNull();

    // Mismatched clientId (e.g. another local project on same port)
    storage.setItem(
      'walde.auth.users',
      JSON.stringify({
        apiVersion: STORED_AUTH_SESSION_API_VERSION,
        userPoolId: POOL.userPoolId,
        clientId: 'different-client-id',
        idToken: 'a.b.c',
        accessToken: 'a.b.c',
        refreshToken: 'r',
        expiresAt: clock.nowMs() + 999_999,
      }),
    );

    const networkErrSession = new UserPoolSession({
      poolSelector: undefined,
      manifestReader: makeManifestReader(POOL),
      identityProvider: makeFakeProvider(async () => err(new WaldeNetworkError('offline', new Error('offline')))),
      sessionStore: store,
      refreshLock: new InProcessAuthRefreshLock(),
      clock,
      userMapper: new IdTokenUserMapper(),
    });

    const staleResolved = await networkErrSession.resolveUser();
    expect(staleResolved.isOk()).toBe(true);
    expect(staleResolved.unwrap().isNone()).toBe(true);
    expect(storage.getItem('walde.auth.users')).toBeNull();

    // Valid session near expiry with network failure -> keeps stored session!
    const validIdToken = makeFakeJwt({ sub: 'sub-1', email: 'ada@example.com', email_verified: true, 'cognito:username': 'ada@example.com' });
    networkErrSession.saveAuthenticatedTokens({
      pool: POOL,
      tokens: { idToken: validIdToken, accessToken: 'a', refreshToken: 'r', expiresIn: 60 },
    });
    const failedRefresh = await networkErrSession.resolveUser();
    expect(failedRefresh.isErr()).toBe(true);
    expect(failedRefresh.unwrapErr()).toBeInstanceOf(WaldeNetworkError);
    expect(storage.getItem('walde.auth.users')).not.toBeNull();

    // Rejected refresh -> clears stored session, fires listener with none(), resolveUser returns ok(none()), requireAuthenticatedSession returns err(session-expired)
    const rejectedSession = new UserPoolSession({
      poolSelector: undefined,
      manifestReader: makeManifestReader(POOL),
      identityProvider: makeFakeProvider(async () =>
        err(new WaldeAuthFlowError('session-expired', 'Your session has expired.')),
      ),
      sessionStore: store,
      refreshLock: new InProcessAuthRefreshLock(),
      clock,
      userMapper: new IdTokenUserMapper(),
    });
    const notifications: Array<Option<WaldeUser<string>>> = [];
    const unsub = rejectedSession.onChange((u) => notifications.push(u));
    const resolvedAfterReject = await rejectedSession.resolveUser();
    expect(resolvedAfterReject.isOk()).toBe(true);
    expect(resolvedAfterReject.unwrap().isNone()).toBe(true);
    expect(storage.getItem('walde.auth.users')).toBeNull();
    expect(notifications).toHaveLength(1);
    expect(notifications[0].isNone()).toBe(true);

    // Calling requireAuthenticatedSession with no stored session -> not-signed-in
    const noSession = await rejectedSession.requireAuthenticatedSession();
    expect(noSession.isErr()).toBe(true);
    expect((noSession.unwrapErr() as WaldeAuthFlowError).reason).toBe('not-signed-in');

    // Calling requireAuthenticatedSession with rejected refresh -> session-expired
    rejectedSession.saveAuthenticatedTokens({
      pool: POOL,
      tokens: { idToken: validIdToken, accessToken: 'a', refreshToken: 'forged', expiresIn: 60 },
    });
    const expiredResult = await rejectedSession.requireAuthenticatedSession();
    expect(expiredResult.isErr()).toBe(true);
    expect((expiredResult.unwrapErr() as WaldeAuthFlowError).reason).toBe('session-expired');
    unsub();
  });
});

const USER_CLAIMS = { sub: 'sub-1', email: 'ada@example.com', email_verified: true, 'cognito:username': 'ada@example.com' };
const STAFF: UserPoolConfig = { ...POOL, name: 'staff', default: false, userPoolId: 'local_Staff', clientId: 'staffclient1234567890abcde' };
const SESSION_KEY = 'walde.auth.users';
const DEFAULT_POOL_KEY = 'walde.default-user-pool';

function readerOf(pools: readonly UserPoolConfig[]): IUserPoolManifestReader {
  const manifest: UserPoolManifest = { pools, apis: {} };
  return {
    read: async () => ok(manifest),
    resolvePool: async (name) => ok(pools.find((pool) => (name === undefined ? pool.default : pool.name === name))!),
    peekManifest: () => null, // not read yet: a new page load
  };
}

function offlineReader(): IUserPoolManifestReader {
  const offline = async (): Promise<Result<never, WaldeNetworkError>> => err(new WaldeNetworkError('offline', new Error('offline')));
  return { read: offline, resolvePool: offline, peekManifest: () => null };
}

/** A session as another tab, or an earlier page load, left it in the storage. */
function storeSession(storage: Storage, pool: UserPoolConfig, refreshToken: string, expiresAt: number): void {
  new LocalStorageAuthSessionStore(storage, null).write(
    pool.name,
    {
      apiVersion: STORED_AUTH_SESSION_API_VERSION,
      userPoolId: pool.userPoolId,
      clientId: pool.clientId,
      idToken: makeFakeJwt(USER_CLAIMS),
      accessToken: `access-of-${refreshToken}`,
      refreshToken,
      expiresAt,
    },
    { isDefaultPool: pool.default },
  );
}

interface SessionUnderTest {
  readonly selector?: string;
  readonly storage: Storage;
  readonly events?: FakeEventTarget;
  readonly reader: IUserPoolManifestReader;
  readonly onRefresh?: () => Promise<Result<RefreshedTokensResponse, any>>;
  readonly revoked?: Array<{ readonly pool: string; readonly refreshToken: string }>;
}

function sessionOver(params: SessionUnderTest): UserPoolSession {
  return new UserPoolSession({
    poolSelector: params.selector,
    manifestReader: params.reader,
    identityProvider: {
      ...makeFakeProvider(params.onRefresh ?? (async () => err(new WaldeNetworkError('offline', new Error('offline'))))),
      revokeToken: async ({ pool, refreshToken }) => {
        params.revoked?.push({ pool: pool.name, refreshToken });
        return ok(undefined);
      },
    },
    sessionStore: new LocalStorageAuthSessionStore(params.storage, params.events ?? null),
    refreshLock: new InProcessAuthRefreshLock(),
    clock: new FakeClock(),
    userMapper: new IdTokenUserMapper(),
  });
}

const FAR = 1_700_000_000_000 + 3600 * 1000;
const SOON = 1_700_000_000_000 + 60 * 1000;

describe('UserPoolSession across tabs (#1959)', () => {
  it.each([
    ['the default pool', undefined],
    ['a named pool', 'users'],
  ])('tells a tab that cannot read the manifest that %s was signed out in another one', async (_, selector) => {
    const storage = new FakeStorage();
    const events = new FakeEventTarget();
    storeSession(storage, POOL, 'refresh-1', FAR);
    storeSession(storage, STAFF, 'refresh-staff', FAR);
    const seen: Array<Option<WaldeUser<string>>> = [];
    sessionOver({ selector, storage, events, reader: offlineReader() }).onChange((user) => seen.push(user));

    // The other tab signs both pools out: every item is gone before this tab hears of any.
    storage.clear();
    events.dispatch({ key: 'walde.auth.staff', newValue: null, storageArea: storage });
    for (let i = 0; i < 10; i += 1) {
      await Promise.resolve();
    }
    expect(seen).toEqual([]);
    events.dispatch({ key: SESSION_KEY, newValue: null, storageArea: storage });

    expect(seen.map((user) => user.isNone())).toEqual([true]);
  });

  it('keeps the storage empty when another tab signs out during a refresh', async () => {
    const storage = new FakeStorage();
    storeSession(storage, POOL, 'refresh-1', SOON);
    const session = sessionOver({
      storage,
      reader: readerOf([POOL]),
      onRefresh: async () => {
        storage.removeItem(SESSION_KEY);
        return ok({ idToken: makeFakeJwt(USER_CLAIMS), accessToken: 'access-2', expiresIn: 3600 });
      },
    });

    expect((await session.resolveTokens({ maxAgeMs: ANY_TOKEN_AGE_MS })).unwrap().isNone()).toBe(true);

    expect(storage.getItem(SESSION_KEY)).toBeNull();
  });

  it.each([
    ['answers new tokens', async () => ok({ idToken: makeFakeJwt(USER_CLAIMS), accessToken: 'access-2', expiresIn: 3600 })],
    ['is refused', async () => err(new WaldeAuthFlowError('session-expired', 'expired'))],
    ['fails on the network', async () => err(new WaldeNetworkError('offline', new Error('offline')))],
  ])('keeps the session of a sign-in made during a refresh that %s', async (_, answer) => {
    const storage = new FakeStorage();
    storeSession(storage, POOL, 'refresh-1', SOON);
    const session = sessionOver({
      storage,
      reader: readerOf([POOL]),
      onRefresh: async () => {
        storeSession(storage, POOL, 'refresh-2', FAR);
        return await answer();
      },
    });

    const tokens = (await session.resolveTokens({ maxAgeMs: ANY_TOKEN_AGE_MS })).unwrap();

    expect(tokens.isSome() && tokens.value.accessToken).toBe('access-of-refresh-2');
    expect(JSON.parse(storage.getItem(SESSION_KEY) ?? '{}')).toMatchObject({ refreshToken: 'refresh-2' });
  });
});

describe('UserPoolSession.signOut() of a site that changed its default pool (#1959)', () => {
  it('signs the recorded default and the new one out, each at the pool that issued it', async () => {
    const storage = new FakeStorage();
    storeSession(storage, STAFF, 'refresh-staff', FAR);
    storeSession(storage, POOL, 'refresh-1', FAR);
    const revoked: Array<{ readonly pool: string; readonly refreshToken: string }> = [];
    const pools = [{ ...POOL, default: false }, { ...STAFF, default: true }];

    const result = await sessionOver({ storage, reader: readerOf(pools), revoked }).signOut();

    expect(result.isOk()).toBe(true);
    expect(storage.length).toBe(0);
    expect(revoked).toEqual([
      { pool: 'users', refreshToken: 'refresh-1' },
      { pool: 'staff', refreshToken: 'refresh-staff' },
    ]);
  });

  it('succeeds without a revocation when the site no longer publishes the pool of the session', async () => {
    const storage = new FakeStorage();
    storeSession(storage, POOL, 'refresh-1', FAR);
    const revoked: Array<{ readonly pool: string; readonly refreshToken: string }> = [];

    const result = await sessionOver({ storage, reader: readerOf([{ ...STAFF, default: true }]), revoked }).signOut();

    expect(result.isOk()).toBe(true);
    expect(storage.length).toBe(0);
    expect(revoked).toEqual([]);
  });

  it('removes the default pool record of a session the app removed itself', async () => {
    const storage = new FakeStorage();
    storeSession(storage, POOL, 'refresh-1', FAR);
    storage.removeItem(SESSION_KEY);
    expect(storage.getItem(DEFAULT_POOL_KEY)).not.toBeNull();

    await sessionOver({ storage, reader: offlineReader() }).signOut();

    expect(storage.length).toBe(0);
  });
});

describe('UserPoolSession.resolveTokens() with a maximum age', () => {
  const FIVE_MINUTES = 5 * 60 * 1000;
  /** The issue time in the token is an hour off the device's clock, as on a device whose clock is wrong. */
  const TOKEN_IAT = Math.floor(1_700_000_000_000 / 1000) - 3600;

  function tokenOf(label: string): string {
    return makeFakeJwt({ ...USER_CLAIMS, label, iat: TOKEN_IAT, exp: TOKEN_IAT + 3600 });
  }

  /** A session issued now, on a clock the test moves, whose refreshes it counts and answers. */
  function issuedNow(onRefresh: () => Promise<Result<RefreshedTokensResponse, any>>, storage = new FakeStorage(), clock = new FakeClock(), lock = new InProcessAuthRefreshLock()) {
    const session = new UserPoolSession({
      poolSelector: 'users',
      manifestReader: makeManifestReader(POOL),
      identityProvider: makeFakeProvider(onRefresh),
      sessionStore: new LocalStorageAuthSessionStore(storage, null),
      refreshLock: lock,
      clock,
      userMapper: new IdTokenUserMapper(),
    });
    session.saveAuthenticatedTokens({ pool: POOL, tokens: { idToken: tokenOf('first'), accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 3600 } });
    return { session, storage, clock, lock };
  }

  async function idTokenOf(session: UserPoolSession, maxAgeMs: number): Promise<string> {
    const tokens = (await session.resolveTokens({ maxAgeMs })).unwrap();
    return tokens.isSome() ? tokens.value.idToken : '';
  }

  it('keeps a token issued more recently, and refreshes an older one', async () => {
    let refreshes = 0;
    const { session, clock } = issuedNow(async () => {
      refreshes += 1;
      return ok({ idToken: tokenOf('second'), accessToken: 'access-2', expiresIn: 3600 });
    });

    clock.currentMs += FIVE_MINUTES;
    expect(await idTokenOf(session, FIVE_MINUTES)).toBe(tokenOf('first'));
    clock.currentMs += 1;
    expect(await idTokenOf(session, FIVE_MINUTES)).toBe(tokenOf('second'));
    expect(await idTokenOf(session, FIVE_MINUTES)).toBe(tokenOf('second'));
    expect(refreshes).toBe(1);
  });

  it('leaves the token alone for a caller that takes any age', async () => {
    let refreshes = 0;
    const { session, clock } = issuedNow(async () => {
      refreshes += 1;
      return ok({ idToken: tokenOf('second'), accessToken: 'access-2', expiresIn: 3600 });
    });

    clock.currentMs += 50 * 60 * 1000;
    expect(await idTokenOf(session, ANY_TOKEN_AGE_MS)).toBe(tokenOf('first'));
    expect(refreshes).toBe(0);
  });

  it('refreshes a token that does not tell when it was issued', async () => {
    const { session } = issuedNow(async () => ok({ idToken: tokenOf('second'), accessToken: 'access-2', expiresIn: 3600 }));
    session.saveAuthenticatedTokens({ pool: POOL, tokens: { idToken: makeFakeJwt(USER_CLAIMS), accessToken: 'a', refreshToken: 'refresh-1', expiresIn: 3600 } });

    expect(await idTokenOf(session, FIVE_MINUTES)).toBe(tokenOf('second'));
  });

  it('refreshes once for two tabs that ask together, whatever the age they accept', async () => {
    let refreshes = 0;
    const onRefresh = async (): Promise<Result<RefreshedTokensResponse, any>> => {
      refreshes += 1;
      await Promise.resolve();
      return ok({ idToken: tokenOf(`refresh-${refreshes}`), accessToken: 'access-2', expiresIn: 3600 });
    };
    const first = issuedNow(onRefresh);
    const second = issuedNow(onRefresh, first.storage, first.clock, first.lock);
    first.clock.currentMs += 60_000;

    const answers = await Promise.all([idTokenOf(first.session, 0), idTokenOf(second.session, 0)]);

    expect(refreshes).toBe(1);
    expect(answers).toEqual([tokenOf('refresh-1'), tokenOf('refresh-1')]);
  });

  it('answers the stored token when Cognito throttles, for as long as it is valid', async () => {
    const throttled = new WaldeAuthFlowError('too-many-requests', 'Too many attempts.');
    const { session, clock } = issuedNow(async () => err(throttled));

    clock.currentMs += 58 * 60 * 1000;
    expect(await idTokenOf(session, FIVE_MINUTES)).toBe(tokenOf('first'));
    expect((await session.resolveTokens({ maxAgeMs: ANY_TOKEN_AGE_MS })).unwrapErr()).toBe(throttled);
    clock.currentMs += 2 * 60 * 1000;
    expect((await session.resolveTokens({ maxAgeMs: FIVE_MINUTES })).unwrapErr()).toBe(throttled);
  });

  it('answers nobody when the session is over', async () => {
    const { session, clock, storage } = issuedNow(async () => err(new WaldeAuthFlowError('session-expired', 'expired')));
    clock.currentMs += 10 * 60 * 1000;

    expect((await session.resolveTokens({ maxAgeMs: FIVE_MINUTES })).unwrap().isNone()).toBe(true);
    expect(storage.getItem(SESSION_KEY)).toBeNull();
  });
});
