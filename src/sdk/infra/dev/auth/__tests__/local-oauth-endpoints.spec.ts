import * as fs from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { CognitoSrpClient } from '@/sdk/domain/entities/auth/srp-client';
import { CognitoSrpServer } from '@/sdk/domain/entities/auth/srp-server';
import { SrpVerifierFactory } from '@/sdk/domain/entities/auth/srp-verifier-factory';
import type { UserPoolConfig } from '@/sdk/domain/entities/auth/user-pool-config';
import { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { WaldeAuthFlowError } from '@/sdk/domain/errors';
import { CompleteGoogleSignIn } from '@/sdk/domain/interactors/auth/complete-google-sign-in';
import { StartGoogleSignIn } from '@/sdk/domain/interactors/auth/start-google-sign-in';
import {
  FakeNavigator,
  FakeTransactionStore,
  fakeManifestReader,
  makeSessionRegistry,
} from '@/sdk/domain/interactors/auth/__tests__/google-sign-in-fakes';
import { FetchOAuthTokenExchanger } from '@/sdk/infra/adapters/auth/fetch-oauth-token-exchanger';
import { FetchUserPoolIdentityProvider } from '@/sdk/infra/adapters/auth/fetch-user-pool-identity-provider';
import { SystemClock } from '@/sdk/infra/adapters/auth/system-clock';
import { WebCryptoSrpCrypto } from '@/sdk/infra/adapters/auth/web-crypto-srp-crypto';
import { LocalUserPoolStore } from '../../local-user-pool-store';
import { LocalAuthConsole } from '../local-auth-console';
import { LocalAuthServer } from '../local-auth-server';
import { LocalAuthStateStore } from '../local-auth-state-store';
import { LocalGoogleConsentPage } from '../local-google-consent-page';
import { localGoogleSubject } from '../local-oauth-endpoints';
import { LocalSigningKeys } from '../local-signing-keys';
import { LocalTokenIssuer } from '../local-token-issuer';
import { LocalTotp } from '../local-totp';
import { LocalUserPoolIdentity } from '../local-user-pool-identity';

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

function definition(name: string, google: boolean): UserPoolDefinition {
  return new UserPoolDefinition({
    poolClass: {} as never,
    name,
    selfSignUp: true,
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
    default: name === 'members',
    terminationProtection: false,
    identityProviders: google
      ? [{ kind: 'google', clientIdVariable: 'GOOGLE_CLIENT_ID', clientSecretSecret: 'GOOGLE_CLIENT_SECRET' }]
      : [],
    oauthCallbackPath: '/auth/callback',
  });
}

async function startLocalAuth() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-local-oauth-'));
  CLEANUPS.push(() => fs.rmSync(root, { recursive: true, force: true }));

  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  CLEANUPS.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;

  const pools = [];
  for (const [name, google] of [['members', true], ['staff', false]] as const) {
    const store = new LocalUserPoolStore(path.join(root, name), definition(name, google));
    const metadata = await store.reconcile();
    const identity = new LocalUserPoolIdentity({
      poolName: name,
      userPoolId: metadata.userPoolId,
      clientId: metadata.clientId,
      port,
    });
    pools.push({ definition: store.definition, identity, store });
  }

  const signingKeys = new LocalSigningKeys({ localUserPoolRoot: root });
  const clock = new SystemClock();
  const srpCrypto = new WebCryptoSrpCrypto();
  const auth = new LocalAuthServer({
    pools,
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
  server.on('request', (request, response) => {
    void auth.handleRequest(request, response);
  });

  const members = pools[0];
  const poolConfig: UserPoolConfig = {
    name: 'members',
    default: true,
    userPoolId: members.identity.userPoolId,
    clientId: members.identity.clientId,
    region: 'local',
    endpoint: `${origin}/_walde/auth/members`,
    attributes: [],
    federation: [
      {
        provider: 'google',
        authorizeUrl: `${origin}/_walde/auth/members/oauth2/authorize`,
        tokenUrl: `${origin}/_walde/auth/members/oauth2/token`,
        callbackPath: '/auth/callback',
      },
    ],
  };
  return { origin, members, poolConfig };
}

/** Starts a sign-in with the real interactor and answers the authorize URL it navigated to. */
async function startSignIn(poolConfig: UserPoolConfig) {
  const navigator = new FakeNavigator('http://app.test/sign-in');
  const transactions = new FakeTransactionStore();
  const reader = fakeManifestReader([poolConfig]);
  const started = await new StartGoogleSignIn(reader, transactions, navigator, new WebCryptoSrpCrypto()).execute({
    poolSelector: 'members',
    redirect: '/account',
  });
  expect(started.isOk()).toBe(true);
  return { authorizeUrl: navigator.navigations[0], transactions, reader };
}

/** Submits the consent form the way the browser would, and answers the callback URL. */
async function submitConsent(
  authorizeUrl: string,
  fields: Readonly<Record<string, string>>,
): Promise<{ readonly status: number; readonly location: string | null }> {
  const form = new URLSearchParams(new URL(authorizeUrl).searchParams);
  for (const [name, value] of Object.entries(fields)) {
    form.set(name, value);
  }
  const response = await fetch(authorizeUrl.split('?')[0], {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    redirect: 'manual',
  });
  return { status: response.status, location: response.headers.get('location') };
}

describe('Local OAuth endpoints of walde dev', () => {
  it('renders the consent page, creates and links a user, and completes the sign-in through the token endpoint', async () => {
    const { members, poolConfig } = await startLocalAuth();
    const { authorizeUrl, transactions, reader } = await startSignIn(poolConfig);

    const page = await fetch(authorizeUrl);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    const html = await page.text();
    expect(html).toContain('simulates Google');
    expect(html).toContain('name="code_challenge"');

    const consent = await submitConsent(authorizeUrl, {
      email: 'Ada@Gmail.com',
      name: 'Ada Lovelace',
      email_verified: 'true',
      action: 'continue',
    });
    expect(consent.status).toBe(302);
    const callback = new URL(consent.location ?? '');
    expect(`${callback.origin}${callback.pathname}`).toBe('http://app.test/auth/callback');
    expect(callback.searchParams.get('state')).toBe(transactions.read('members')?.state);
    expect(callback.searchParams.get('code')).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const created = await members.store.findByEmail('ada@gmail.com');
    expect(created.isSome()).toBe(true);
    const user = created.isSome() ? created.value : null;
    expect(user?.status).toBe('CONFIRMED');
    expect(user?.attributes['email_verified']).toBe('true');
    expect(user?.attributes['name']).toBe('Ada Lovelace');
    expect(JSON.parse(user?.attributes['identities'] ?? '[]')).toEqual([
      expect.objectContaining({
        userId: localGoogleSubject('ada@gmail.com'),
        providerName: 'Google',
        providerType: 'Google',
      }),
    ]);

    const { registry, sessionStore } = makeSessionRegistry(reader);
    const completed = await new CompleteGoogleSignIn(
      registry,
      transactions,
      new FakeNavigator(callback.toString()),
      new FetchOAuthTokenExchanger(),
    ).execute<'members'>({ poolSelector: 'members' });
    expect(completed.isOk()).toBe(true);
    expect(completed.isOk() && completed.value.user.id).toBe(user?.sub);
    expect(completed.isOk() && completed.value.redirect).toBe('/account');

    // The refresh token the token endpoint issued refreshes through InitiateAuth like a password session's.
    const stored = sessionStore.read('members');
    const refreshed = await new FetchUserPoolIdentityProvider().refreshTokens({
      pool: poolConfig,
      refreshToken: stored?.refreshToken ?? '',
    });
    expect(refreshed.isOk()).toBe(true);
  });

  it('links a confirmed user of the same email and keeps one identity on a second sign-in', async () => {
    const { members, poolConfig } = await startLocalAuth();
    const existing = await members.store.createUser({
      email: 'ada@gmail.com',
      attributes: { email: 'ada@gmail.com', email_verified: 'true' },
      status: 'CONFIRMED',
      enabled: true,
      groups: [],
      srp: { salt: 'aa', verifier: 'bb' },
      codes: [],
      totp: { state: 'none', secret: '' },
      sessions: [],
    });

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { authorizeUrl } = await startSignIn(poolConfig);
      const consent = await submitConsent(authorizeUrl, {
        email: 'ada@gmail.com',
        name: 'Ada',
        email_verified: 'true',
        action: 'continue',
      });
      expect(new URL(consent.location ?? '').searchParams.has('code')).toBe(true);
    }

    const users = await members.store.listUsers();
    expect(users).toHaveLength(1);
    expect(users[0].sub).toBe(existing.sub);
    expect(users[0].srp).toEqual({ salt: 'aa', verifier: 'bb' });
    expect(JSON.parse(users[0].attributes['identities'] ?? '[]')).toHaveLength(1);
  });

  it('confirms an unconfirmed user, verifies its email, and replaces its password', async () => {
    const { members, poolConfig } = await startLocalAuth();
    await members.store.createUser({
      email: 'ada@gmail.com',
      attributes: { email: 'ada@gmail.com', email_verified: 'false' },
      status: 'UNCONFIRMED',
      enabled: true,
      groups: [],
      srp: { salt: 'aa', verifier: 'bb' },
      codes: [{ purpose: 'confirm-sign-up', codeSha256: 'x', expiresAt: '2099-01-01T00:00:00.000Z' }],
      totp: { state: 'none', secret: '' },
      sessions: [],
    });

    const { authorizeUrl } = await startSignIn(poolConfig);
    await submitConsent(authorizeUrl, { email: 'ada@gmail.com', email_verified: 'true', action: 'continue' });

    const user = (await members.store.listUsers())[0];
    expect(user.status).toBe('CONFIRMED');
    expect(user.attributes['email_verified']).toBe('true');
    expect(user.srp.verifier).not.toBe('bb');
    expect(user.codes).toEqual([]);
    expect(JSON.parse(user.attributes['identities'] ?? '[]')).toHaveLength(1);
  });

  it('refuses an unverified email and maps a cancel to access_denied, creating no user', async () => {
    const { members, poolConfig } = await startLocalAuth();

    const unverified = await startSignIn(poolConfig);
    const refused = await submitConsent(unverified.authorizeUrl, { email: 'ada@gmail.com', action: 'continue' });
    const refusedUrl = new URL(refused.location ?? '');
    expect(refusedUrl.searchParams.get('error')).toBe('invalid_request');
    expect(refusedUrl.searchParams.get('error_description')).toBe(
      'PreSignUp failed with error Google did not verify this email address.',
    );
    expect(refusedUrl.searchParams.get('state')).toBe(unverified.transactions.read('members')?.state);

    const { registry } = makeSessionRegistry(unverified.reader);
    const denied = await new CompleteGoogleSignIn(
      registry,
      unverified.transactions,
      new FakeNavigator(refusedUrl.toString()),
      new FetchOAuthTokenExchanger(),
    ).execute({ poolSelector: 'members' });
    expect(denied.isErr() && (denied.error as WaldeAuthFlowError).reason).toBe('oauth-denied');

    const cancelled = await startSignIn(poolConfig);
    const cancel = await submitConsent(cancelled.authorizeUrl, { action: 'cancel' });
    expect(new URL(cancel.location ?? '').searchParams.get('error')).toBe('access_denied');

    expect(await members.store.listUsers()).toEqual([]);
  });

  it('exchanges a code once, and only with the verifier of its challenge', async () => {
    const { poolConfig } = await startLocalAuth();
    const { authorizeUrl, transactions } = await startSignIn(poolConfig);
    const consent = await submitConsent(authorizeUrl, {
      email: 'ada@gmail.com',
      email_verified: 'true',
      action: 'continue',
    });
    const code = new URL(consent.location ?? '').searchParams.get('code') ?? '';
    const exchanger = new FetchOAuthTokenExchanger();
    const base = {
      tokenUrl: poolConfig.federation?.[0].tokenUrl ?? '',
      clientId: poolConfig.clientId,
      code,
      redirectUri: 'http://app.test/auth/callback',
    };

    const wrongVerifier = await exchanger.exchange({ ...base, verifier: 'w'.repeat(64) });
    expect(wrongVerifier.isErr() && (wrongVerifier.error as WaldeAuthFlowError).reason).toBe('oauth-exchange-failed');
    expect(wrongVerifier.isErr() && wrongVerifier.error.details?.['providerError']).toBe('invalid_grant');

    // The failed attempt consumed the code, as a single-use code must be.
    const replay = await exchanger.exchange({ ...base, verifier: transactions.read('members')?.verifier ?? '' });
    expect(replay.isErr() && (replay.error as WaldeAuthFlowError).reason).toBe('oauth-exchange-failed');
  });

  it('refuses an authorize request it cannot trust with a redirect, and serves no endpoints for a pool without a provider', async () => {
    const { origin, poolConfig } = await startLocalAuth();
    const { authorizeUrl } = await startSignIn(poolConfig);

    const wrongCallback = new URL(authorizeUrl);
    wrongCallback.searchParams.set('redirect_uri', 'http://app.test/elsewhere');
    const refused = await fetch(wrongCallback, { redirect: 'manual' });
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain('/auth/callback');

    const wrongClient = new URL(authorizeUrl);
    wrongClient.searchParams.set('client_id', 'someone-else');
    expect((await fetch(wrongClient, { redirect: 'manual' })).status).toBe(400);

    const plain = new URL(authorizeUrl);
    plain.searchParams.delete('code_challenge');
    expect((await fetch(plain, { redirect: 'manual' })).status).toBe(400);

    expect((await fetch(`${origin}/_walde/auth/staff/oauth2/authorize`)).status).toBe(404);
    expect((await fetch(`${origin}/_walde/auth/staff/oauth2/token`, { method: 'POST' })).status).toBe(404);
  });
});

describe('LocalGoogleConsentPage', () => {
  it('states it simulates Google, carries the authorize parameters, and escapes every value', () => {
    const html = new LocalGoogleConsentPage().render({
      poolName: 'members',
      actionPath: '/_walde/auth/members/oauth2/authorize',
      authorizeParams: { state: '"><script>alert(1)</script>', client_id: 'client-1' },
    });
    expect(html).toContain('Simulated Google sign-in');
    expect(html).toContain('no request reaches Google');
    expect(html).toContain('<input type="hidden" name="client_id" value="client-1">');
    expect(html).toContain('value="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"');
    expect(html).not.toContain('<script>');
    expect(html).toContain('name="email"');
    expect(html).toContain('name="email_verified"');
  });
});
