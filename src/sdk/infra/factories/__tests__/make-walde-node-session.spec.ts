import * as fs from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as browserEntry from '@/browser';
import type { Option } from '@/std';
import { PUBLIC_USER_POOLS_MANIFEST_API_VERSION } from '@/sdk/domain/entities/auth/user-pool-config';
import { CognitoSrpClient } from '@/sdk/domain/entities/auth/srp-client';
import { CognitoSrpServer } from '@/sdk/domain/entities/auth/srp-server';
import { SrpVerifierFactory } from '@/sdk/domain/entities/auth/srp-verifier-factory';
import { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { userPoolUsername } from '@/sdk/domain/entities/user-pool';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { WaldeUser } from '@/sdk/domain/entities/auth/walde-user';
import type { WaldeAuthStorage } from '@/sdk/domain/ports/out/auth-storage';
import { SystemClock } from '@/sdk/infra/adapters/auth/system-clock';
import { WebCryptoSrpCrypto } from '@/sdk/infra/adapters/auth/web-crypto-srp-crypto';
import { LocalAuthConsole } from '@/sdk/infra/dev/auth/local-auth-console';
import { LocalAuthServer } from '@/sdk/infra/dev/auth/local-auth-server';
import { LocalAuthStateStore } from '@/sdk/infra/dev/auth/local-auth-state-store';
import { LocalSigningKeys } from '@/sdk/infra/dev/auth/local-signing-keys';
import { LocalTokenIssuer } from '@/sdk/infra/dev/auth/local-token-issuer';
import { LocalTotp } from '@/sdk/infra/dev/auth/local-totp';
import { LocalUserPoolIdentity } from '@/sdk/infra/dev/auth/local-user-pool-identity';
import { LocalUserPoolStore } from '@/sdk/infra/dev/local-user-pool-store';
import { MakeWalde } from '@/sdk/make-walde';

/**
 * Issue #1881: in Node, with no `localStorage`, the `auth()` and `cloud()`
 * facades of one `MakeWalde()` instance must share the session, so a Cloud API
 * call after a sign-in carries the user's ID token. The site is real HTTP: the
 * local auth server of `walde dev` speaks Cognito's SRP, and a stub API route
 * records the `Authorization` header it receives.
 */

const CLEANUPS: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  while (CLEANUPS.length > 0) {
    await CLEANUPS.pop()?.();
  }
});

class SilentConsole extends LocalAuthConsole {
  override logRequest(): void {}
  override printVerificationCode(): void {}
  override printPasswordResetCode(): void {}
}

const EMAIL = 'ada@example.com';
const PASSWORD = 'correct horse battery';

function definition(): UserPoolDefinition {
  return new UserPoolDefinition({
    poolClass: {} as never,
    name: 'members',
    selfSignUp: false,
    groups: [],
    attributes: [],
    passwordPolicy: {
      minimumLength: 8,
      requireUppercase: false,
      requireLowercase: false,
      requireNumbers: false,
      requireSymbols: false,
    },
    mfa: 'off',
    default: true,
    terminationProtection: false,
    identityProviders: [],
    oauthCallbackPath: '/auth/callback',
  });
}

interface LocalSite {
  readonly origin: string;
  /** The `Authorization` header of each call to `/_walde/api/get-profile`, `null` when absent. */
  readonly apiAuthorizations: Array<string | null>;
  readonly manifestReads: () => number;
}

async function startLocalSite(): Promise<LocalSite> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-node-session-'));
  CLEANUPS.push(() => fs.rmSync(root, { recursive: true, force: true }));

  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  CLEANUPS.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;

  const store = new LocalUserPoolStore(path.join(root, 'members'), definition());
  const metadata = await store.reconcile();
  const identity = new LocalUserPoolIdentity({
    poolName: 'members',
    userPoolId: metadata.userPoolId,
    clientId: metadata.clientId,
    port,
  });

  const srpCrypto = new WebCryptoSrpCrypto();
  const srp = await new SrpVerifierFactory(srpCrypto).create({
    userPoolId: identity.userPoolId,
    userIdForSrp: userPoolUsername(EMAIL),
    password: PASSWORD,
  });
  await store.createUser({
    email: EMAIL,
    attributes: { email_verified: 'true' },
    status: 'CONFIRMED',
    enabled: true,
    groups: [],
    srp,
    codes: [],
    totp: { state: 'none', secret: '' },
    sessions: [],
  });

  const signingKeys = new LocalSigningKeys({ localUserPoolRoot: root });
  const clock = new SystemClock();
  const auth = new LocalAuthServer({
    pools: [{ definition: store.definition, identity, store }],
    signingKeys,
    tokenIssuer: new LocalTokenIssuer(signingKeys, clock),
    stateStore: new LocalAuthStateStore(),
    totp: new LocalTotp(),
    srpServer: new CognitoSrpServer(srpCrypto),
    srpClient: new CognitoSrpClient(srpCrypto),
    verifierFactory: new SrpVerifierFactory(srpCrypto),
    authConsole: new SilentConsole(),
    clock,
  });
  await auth.initialize();

  const manifest = {
    apiVersion: PUBLIC_USER_POOLS_MANIFEST_API_VERSION,
    pools: [
      {
        name: 'members',
        default: true,
        region: identity.region,
        userPoolId: identity.userPoolId,
        clientId: identity.clientId,
        endpoint: identity.endpoint,
        selfSignUp: false,
        mfa: 'off',
        attributes: [],
      },
    ],
    apis: { 'get-profile': { mode: 'required', pools: ['members'] } },
  };

  const apiAuthorizations: Array<string | null> = [];
  let manifestReads = 0;
  server.on('request', (request: http.IncomingMessage, response: http.ServerResponse) => {
    const pathname = (request.url ?? '/').split('?')[0];
    if (pathname === '/_walde/manifests/user-pools.json') {
      manifestReads += 1;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(manifest));
      return;
    }
    if (pathname.startsWith('/_walde/auth/')) {
      void auth.handleRequest(request, response);
      return;
    }
    if (pathname === '/_walde/api/get-profile') {
      const header = request.headers.authorization ?? null;
      apiAuthorizations.push(header);
      response.writeHead(header === null ? 401 : 200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(header === null ? { message: 'Unauthorized' } : { payload: { ok: true }, metadata: {} }));
      return;
    }
    response.writeHead(404);
    response.end();
  });

  return { origin, apiAuthorizations, manifestReads: () => manifestReads };
}

/** A `WaldeAuthStorage` over a plain map, standing in for a file or a keychain. */
class MapAuthStorage implements WaldeAuthStorage {
  readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

async function signIn(walde: ReturnType<typeof MakeWalde>): Promise<void> {
  const outcome = await walde.auth().user({ email: EMAIL }).password(PASSWORD).signIn().resolve();
  expect(outcome.isOk() && outcome.value.status).toBe('signed-in');
}

async function callProfile(walde: ReturnType<typeof MakeWalde>) {
  const api = walde.cloud().api() as unknown as Record<string, () => { resolve(): Promise<unknown> }>;
  return (await api['getProfile']().resolve()) as { isOk(): boolean };
}

async function callProfileDetailed(walde: ReturnType<typeof MakeWalde>): Promise<browserEntry.WaldeCloudApiError> {
  const api = walde.cloud().api() as unknown as Record<string, () => { resolveDetailed(): Promise<{ unwrapErr(): browserEntry.WaldeCloudApiError }> }>;
  return (await api['getProfile']().resolveDetailed()).unwrapErr();
}

describe('MakeWalde in Node without localStorage (#1881)', () => {
  it('runs with no window and no localStorage data property', () => {
    expect(typeof window).toBe('undefined');
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    expect(descriptor === undefined || !('value' in descriptor)).toBe(true);
  });

  it('sends the session of auth() with a later cloud().api() call of the same instance', async () => {
    const site = await startLocalSite();
    const walde = MakeWalde({ url: site.origin });

    // Before any sign-in, an anonymous call sends no token. It reads the
    // manifest for the path of the API, once for the whole instance (#2045).
    expect((await callProfile(walde)).isOk()).toBe(false);
    expect((await callProfile(walde)).isOk()).toBe(false);
    expect(site.apiAuthorizations.splice(0, 1)).toEqual([null]);
    expect(site.apiAuthorizations).toEqual([null]);
    expect(site.manifestReads()).toBe(1);

    await signIn(walde);
    const result = await callProfile(walde);
    expect(site.manifestReads()).toBe(1);

    expect(result.isOk()).toBe(true);
    expect(site.apiAuthorizations[1]).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  });

  it('keeps each instance in memory to itself by default', async () => {
    const site = await startLocalSite();
    await signIn(MakeWalde({ url: site.origin }));

    expect((await callProfile(MakeWalde({ url: site.origin }))).isOk()).toBe(false);
    expect(site.apiAuthorizations).toEqual([null]);
  });

  it('keeps the session in an injected authStorage, which a later instance reads back', async () => {
    const site = await startLocalSite();
    const storage = new MapAuthStorage();

    await signIn(MakeWalde({ url: site.origin, authStorage: storage }));
    expect([...storage.items.keys()].sort()).toEqual(['walde.auth.members', 'walde.default-user-pool']);
    expect(JSON.parse(storage.items.get('walde.default-user-pool') ?? '{}')).toEqual({ apiVersion: '2026-12-22', pool: 'members' });
    expect(JSON.parse(storage.items.get('walde.auth.members') ?? '{}')).toMatchObject({ userPoolId: expect.any(String), idToken: expect.any(String) });

    // A new instance, as a new process would build, reads the stored session.
    const later = MakeWalde({ url: site.origin, authStorage: storage });
    expect((await callProfile(later)).isOk()).toBe(true);
    expect(site.apiAuthorizations[0]).toMatch(/^Bearer /);

    // Signing out clears it from the storage.
    expect((await later.auth().session().signOut().resolve()).isOk()).toBe(true);
    expect(storage.items.size).toBe(0);
  });

  it('refuses an authStorage without the Storage methods', () => {
    expect(() =>
      MakeWalde({ url: 'http://127.0.0.1:1', authStorage: { getItem: () => null } as unknown as WaldeAuthStorage }),
    ).toThrow(WaldeConfigurationError);
  });
});

const MANIFEST_PATH = '/_walde/manifests/user-pools.json';
const API_PATH = '/_walde/api/';
const SESSION_KEY = 'walde.auth.members';
const DEFAULT_POOL_KEY = 'walde.default-user-pool';
const REFRESH = 'InitiateAuth';
const REVOKE = 'RevokeToken';

interface NetworkRequest {
  readonly url: string;
  /** The Cognito operation of a request to the identity provider, `null` for any other. */
  readonly operation: string | null;
}

/**
 * Puts `behaviour` between the SDK and the site: it answers a request, throws,
 * or never settles, and `undefined` lets the request through. The returned
 * list holds every request the SDK made.
 */
function interceptFetch(behaviour: (request: NetworkRequest) => Promise<Response> | undefined): NetworkRequest[] {
  const real = globalThis.fetch;
  const requests: NetworkRequest[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const target = new Headers(init?.headers).get('X-Amz-Target');
    const request = { url: String(input), operation: target === null ? null : target.slice(target.indexOf('.') + 1) };
    requests.push(request);
    return (await behaviour(request)) ?? (await real(input, init));
  });
  return requests;
}

const failed = async (): Promise<Response> => {
  throw new TypeError('Failed to fetch');
};
const neverSettles = (): Promise<Response> => new Promise<Response>(() => {});

function apiCalls(requests: readonly NetworkRequest[]): readonly NetworkRequest[] {
  return requests.filter((request) => request.url.includes(API_PATH));
}

/** Makes the stored session due for a refresh. */
function expireSoon(storage: MapAuthStorage): void {
  const stored = JSON.parse(storage.items.get(SESSION_KEY) ?? 'null') as Record<string, unknown>;
  storage.items.set(SESSION_KEY, JSON.stringify({ ...stored, expiresAt: Date.now() + 60_000 }));
}

/** A site, and a storage a sign-in of an earlier page load filled. */
async function signedInSite(): Promise<{ readonly site: LocalSite; readonly storage: MapAuthStorage }> {
  const site = await startLocalSite();
  const storage = new MapAuthStorage();
  await signIn(MakeWalde({ url: site.origin, authStorage: storage }));
  return { site, storage };
}

type Selector = 'the default pool' | 'a named pool';

function authOf(walde: ReturnType<typeof MakeWalde>, selector: Selector): ReturnType<ReturnType<typeof MakeWalde>['auth']> {
  if (selector === 'the default pool') {
    return walde.auth();
  }
  const named = walde.auth.bind(walde) as unknown as (pool: string) => ReturnType<ReturnType<typeof MakeWalde>['auth']>;
  return named('members');
}

const SELECTORS: readonly Selector[] = ['the default pool', 'a named pool'];

describe('MakeWalde without a connection (#1959)', () => {
  it('answers session().resolve() with a WaldeNetworkError the browser entry exports, and its cause', async () => {
    const { site, storage } = await signedInSite();
    interceptFetch(failed);

    const result = await browserEntry.MakeWalde({ url: site.origin, authStorage: storage }).auth().session().resolve();

    const error = result.unwrapErr();
    expect(error).toBeInstanceOf(browserEntry.WaldeNetworkError);
    expect(error.message).toBe('HTTP request failed');
    expect((error as browserEntry.WaldeNetworkError).cause).toEqual(new TypeError('Failed to fetch'));
    expect(storage.items.has(SESSION_KEY)).toBe(true);
  });

  it.each([
    ['cannot be reached', failed],
    ['answers a 503', async (): Promise<Response> => new Response('', { status: 503 })],
  ])('sends no Cloud API call while the manifest %s', async (_, manifestAnswer) => {
    const { site, storage } = await signedInSite();
    const requests = interceptFetch((request) => (request.url.endsWith(MANIFEST_PATH) ? manifestAnswer() : undefined));

    const error = await callProfileDetailed(browserEntry.MakeWalde({ url: site.origin, authStorage: storage }));

    expect(error).toBeInstanceOf(browserEntry.WaldeCloudApiError);
    expect(error.cause).toBeInstanceOf(browserEntry.WaldeNetworkError);
    expect(error.message).toBe(error.cause?.message);
    expect(error.statusCode).toBeUndefined();
    expect(apiCalls(requests)).toEqual([]);
    expect(site.apiAuthorizations).toEqual([]);
  });

  it('sends none of several concurrent calls while the expiring token cannot be refreshed, and all of them after', async () => {
    const { site, storage } = await signedInSite();
    expireSoon(storage);
    let offline = true;
    const requests = interceptFetch((request) => (offline && request.operation === REFRESH ? failed() : undefined));
    const walde = MakeWalde({ url: site.origin, authStorage: storage });

    const errors = await Promise.all([callProfileDetailed(walde), callProfileDetailed(walde), callProfileDetailed(walde)]);

    expect(errors.map((error) => error.cause instanceof browserEntry.WaldeNetworkError)).toEqual([true, true, true]);
    expect(apiCalls(requests)).toEqual([]);

    offline = false;
    const results = await Promise.all([callProfile(walde), callProfile(walde)]);
    expect(results.map((result) => result.isOk())).toEqual([true, true]);
    expect(site.apiAuthorizations).toEqual([expect.stringMatching(/^Bearer /), expect.stringMatching(/^Bearer /)]);
  });

  it.each([
    ['answers 404', async (): Promise<Response> => new Response('', { status: 404 })],
    ['answers 403', async (): Promise<Response> => new Response('', { status: 403 })],
    // What Vite answers under `walde dev` when its proxy covers `/_walde/api` alone.
    ['is the page of a single-page app', async (): Promise<Response> => new Response('<!DOCTYPE html>', { status: 200, headers: { 'Content-Type': 'text/html' } })],
  ])('still sends the call without a token when the manifest %s', async (_, manifestAnswer) => {
    const site = await startLocalSite();
    interceptFetch((request) => (request.url.endsWith(MANIFEST_PATH) ? manifestAnswer() : undefined));

    await callProfile(MakeWalde({ url: site.origin, authStorage: new MapAuthStorage() }));

    expect(site.apiAuthorizations).toEqual([null]);
  });

  describe.each(SELECTORS)('signOut() of %s', (selector) => {
    it('clears the session, tells the listeners, and answers the network error when every request fails', async () => {
      const { site, storage } = await signedInSite();
      interceptFetch(failed);
      const auth = authOf(browserEntry.MakeWalde({ url: site.origin, authStorage: storage }), selector);
      const seen: Array<Option<WaldeUser<string>>> = [];
      auth.session().onChange((user) => seen.push(user));

      const result = await auth.session().signOut().resolve();

      expect(result.unwrapErr()).toBeInstanceOf(browserEntry.WaldeNetworkError);
      expect([...storage.items.keys()]).toEqual([]);
      expect(seen.map((user) => user.isNone())).toEqual([true]);
    });

    it('clears the session and tells the listeners while no request ever settles', async () => {
      const { site, storage } = await signedInSite();
      interceptFetch(neverSettles);
      const auth = authOf(MakeWalde({ url: site.origin, authStorage: storage }), selector);
      const seen: Array<Option<WaldeUser<string>>> = [];
      auth.session().onChange((user) => seen.push(user));

      void auth.session().signOut().resolve();

      expect([...storage.items.keys()]).toEqual([]);
      expect(seen.map((user) => user.isNone())).toEqual([true]);
    });

    it('clears the session before a revocation that never settles', async () => {
      const { site, storage } = await signedInSite();
      const requests = interceptFetch((request) => (request.operation === REVOKE ? neverSettles() : undefined));
      const auth = authOf(MakeWalde({ url: site.origin, authStorage: storage }), selector);

      void auth.session().signOut().resolve();
      await vi.waitFor(() => expect(requests.map((request) => request.operation)).toContain(REVOKE));

      expect([...storage.items.keys()]).toEqual([]);
    });
  });

  it('does not bring the session back when a refresh in flight answers after the sign-out', async () => {
    const { site, storage } = await signedInSite();
    expireSoon(storage);
    let releaseRefresh: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const real = globalThis.fetch;
    const operations: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const response = await real(input, init);
      const target = new Headers(init?.headers).get('X-Amz-Target') ?? '';
      if (target.endsWith(REFRESH)) {
        operations.push(REFRESH);
        await held;
      }
      return response;
    });
    const walde = MakeWalde({ url: site.origin, authStorage: storage });

    const resolving = walde.auth().session().resolve();
    await vi.waitFor(() => expect(operations).toEqual([REFRESH]));
    expect((await walde.auth().session().signOut().resolve()).isOk()).toBe(true);
    releaseRefresh();

    expect((await resolving).unwrap().isNone()).toBe(true);
    expect([...storage.items.keys()]).toEqual([]);
  });

  it('signs out a default-pool session 0.9.1 stored, once one read had a connection', async () => {
    const { site, storage } = await signedInSite();
    storage.items.delete(DEFAULT_POOL_KEY);
    expect((await MakeWalde({ url: site.origin, authStorage: storage }).auth().session().resolve()).isOk()).toBe(true);
    interceptFetch(failed);

    await MakeWalde({ url: site.origin, authStorage: storage }).auth().session().signOut().resolve();

    expect([...storage.items.keys()]).toEqual([]);
  });

  it('cannot find a default-pool session 0.9.1 stored before a read with a connection, and says so', async () => {
    const { site, storage } = await signedInSite();
    storage.items.delete(DEFAULT_POOL_KEY);
    interceptFetch(failed);

    const result = await MakeWalde({ url: site.origin, authStorage: storage }).auth().session().signOut().resolve();

    expect(result.unwrapErr()).toBeInstanceOf(browserEntry.WaldeNetworkError);
    expect([...storage.items.keys()]).toEqual([SESSION_KEY]);
  });

  describe('an authStorage that is not a full key-value store', () => {
    it('signs in and out when it refuses every key but the session', async () => {
      const site = await startLocalSite();
      class SessionOnlyStorage extends MapAuthStorage {
        private check(key: string): void {
          if (key !== SESSION_KEY) {
            throw new Error(`Unknown key ${key}`);
          }
        }
        override getItem(key: string): string | null {
          this.check(key);
          return super.getItem(key);
        }
        override setItem(key: string, value: string): void {
          this.check(key);
          super.setItem(key, value);
        }
        override removeItem(key: string): void {
          this.check(key);
          super.removeItem(key);
        }
      }
      const storage = new SessionOnlyStorage();

      await signIn(MakeWalde({ url: site.origin, authStorage: storage }));
      const later = MakeWalde({ url: site.origin, authStorage: storage });

      expect((await callProfile(later)).isOk()).toBe(true);
      expect((await later.auth().session().signOut().resolve()).isOk()).toBe(true);
      expect(storage.items.size).toBe(0);
    });

    it('keeps the session when it holds one value whatever the key', async () => {
      const site = await startLocalSite();
      let slot: string | null = null;
      const storage: WaldeAuthStorage = {
        getItem: () => slot,
        setItem: (_key, value) => {
          slot = value;
        },
        removeItem: () => {
          slot = null;
        },
      };

      await signIn(MakeWalde({ url: site.origin, authStorage: storage }));
      const later = MakeWalde({ url: site.origin, authStorage: storage });

      expect((await callProfile(later)).isOk()).toBe(true);
      expect((await callProfile(later)).isOk()).toBe(true);
      expect(JSON.parse(slot ?? '{}')).toMatchObject({ idToken: expect.any(String) });
      expect((await later.auth().session().signOut().resolve()).isOk()).toBe(true);
      expect(slot).toBeNull();
    });
  });

  it('still revokes the refresh token when the storage refuses the removal, and answers the storage error', async () => {
    const { site, storage } = await signedInSite();
    storage.removeItem = (): void => {
      throw new Error('The storage is read-only');
    };
    const requests = interceptFetch(() => undefined);
    const auth = MakeWalde({ url: site.origin, authStorage: storage }).auth();
    const seen: Array<Option<WaldeUser<string>>> = [];
    auth.session().onChange((user) => seen.push(user));

    const result = await auth.session().signOut().resolve();

    expect(result.unwrapErr().message).toBe('The storage is read-only');
    expect(requests.map((request) => request.operation)).toContain(REVOKE);
    // The session is still on the device, so no listener hears that it is gone.
    expect(seen).toEqual([]);
  });

  it('still revokes the refresh token when a listener throws', async () => {
    const { site, storage } = await signedInSite();
    const requests = interceptFetch(() => undefined);
    const auth = MakeWalde({ url: site.origin, authStorage: storage }).auth();
    auth.session().onChange(() => {
      throw new Error('The listener failed');
    });

    const result = await auth.session().signOut().resolve();

    expect(result.unwrapErr().message).toBe('The listener failed');
    expect([...storage.items.keys()]).toEqual([]);
    expect(requests.map((request) => request.operation)).toContain(REVOKE);
  });
});
