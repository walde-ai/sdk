import * as fs from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { PUBLIC_USER_POOLS_MANIFEST_API_VERSION } from '@/sdk/domain/entities/auth/user-pool-config';
import { CognitoSrpClient } from '@/sdk/domain/entities/auth/srp-client';
import { CognitoSrpServer } from '@/sdk/domain/entities/auth/srp-server';
import { SrpVerifierFactory } from '@/sdk/domain/entities/auth/srp-verifier-factory';
import { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { userPoolUsername } from '@/sdk/domain/entities/user-pool';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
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

describe('MakeWalde in Node without localStorage (#1881)', () => {
  it('runs with no window and no localStorage data property', () => {
    expect(typeof window).toBe('undefined');
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    expect(descriptor === undefined || !('value' in descriptor)).toBe(true);
  });

  it('sends the session of auth() with a later cloud().api() call of the same instance', async () => {
    const site = await startLocalSite();
    const walde = MakeWalde({ url: site.origin });

    // Before any sign-in, an anonymous call reads no manifest and sends no token.
    expect((await callProfile(walde)).isOk()).toBe(false);
    expect(site.apiAuthorizations).toEqual([null]);
    expect(site.manifestReads()).toBe(0);

    await signIn(walde);
    const result = await callProfile(walde);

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
    expect([...storage.items.keys()]).toEqual(['walde.auth.members']);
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
