import { describe, expect, it } from 'vitest';

import { type Result, err, ok } from '@/std';
import {
  WaldeAuthFlowError,
  WaldeConfigurationError,
  type WaldeError,
  WaldeNetworkError,
  WaldeUsageError,
} from '@/sdk/domain/errors';
import type { AuthTokensResponse } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import { CompleteGoogleSignIn } from '../complete-google-sign-in';
import {
  FIXED_NOW_MS,
  FakeNavigator,
  FakeTokenExchanger,
  FakeTransactionStore,
  GOOGLE_POOL,
  PASSWORD_POOL,
  fakeManifestReader,
  makeFakeJwt,
  makeSessionRegistry,
} from './google-sign-in-fakes';

const ID_TOKEN = makeFakeJwt({
  sub: '6f1c2a90-3b1d-4c47-9b0e-2f5c8d7e1a34',
  email: 'ada@gmail.com',
  email_verified: true,
  'cognito:username': 'ada@gmail.com',
  name: 'Ada Lovelace',
});

const TOKENS: AuthTokensResponse = {
  idToken: ID_TOKEN,
  accessToken: 'access-token',
  refreshToken: 'refresh-token',
  expiresIn: 3600,
};

function setup(options: {
  readonly url: string | null;
  readonly transaction?: { readonly state: string; readonly verifier: string; readonly redirect: string | null } | null;
  readonly exchange?: Result<AuthTokensResponse, WaldeError>;
}) {
  const navigator = new FakeNavigator(options.url);
  const store = new FakeTransactionStore();
  if (options.transaction !== null) {
    store.save('members', options.transaction ?? { state: 'state-1', verifier: 'v'.repeat(64), redirect: '/account' });
  }
  const exchanger = new FakeTokenExchanger(options.exchange ?? ok(TOKENS));
  const { registry, sessionStore } = makeSessionRegistry(fakeManifestReader([GOOGLE_POOL, PASSWORD_POOL]));
  const interactor = new CompleteGoogleSignIn(registry, store, navigator, exchanger);
  return { store, exchanger, sessionStore, interactor };
}

describe('CompleteGoogleSignIn', () => {
  it('exchanges the code with the stored verifier, stores the session like a password sign-in, and resolves the user and redirect', async () => {
    const { store, exchanger, sessionStore, interactor } = setup({
      url: 'https://app.example.com/auth/callback?code=the-code&state=state-1',
    });

    const result = await interactor.execute<'members'>({ poolSelector: 'members' });

    expect(result.isOk()).toBe(true);
    const value = result.isOk() ? result.value : null;
    expect(value?.redirect).toBe('/account');
    expect(value?.user.id).toBe('6f1c2a90-3b1d-4c47-9b0e-2f5c8d7e1a34');
    expect(value?.user.email).toBe('ada@gmail.com');
    expect(value?.user.name.isSome() && value.user.name.value).toBe('Ada Lovelace');

    expect(exchanger.calls).toEqual([
      {
        tokenUrl: 'https://w-site-1a2b3c4d.auth.eu-west-1.amazoncognito.com/oauth2/token',
        clientId: 'members-client',
        code: 'the-code',
        verifier: 'v'.repeat(64),
        redirectUri: 'https://app.example.com/auth/callback',
      },
    ]);
    expect(sessionStore.read('members')).toEqual({
      apiVersion: '2026-12-12',
      userPoolId: 'eu-west-1_Members',
      clientId: 'members-client',
      idToken: ID_TOKEN,
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      expiresAt: FIXED_NOW_MS + 3600 * 1000,
    });
    expect(store.read('members')).toBeNull();
  });

  it('resolves the redirect "/" when signIn was given none', async () => {
    const { interactor } = setup({
      url: 'https://app.example.com/auth/callback?code=c&state=s',
      transaction: { state: 's', verifier: 'v'.repeat(64), redirect: null },
    });
    const result = await interactor.execute({ poolSelector: undefined });
    expect(result.isOk() && result.value.redirect).toBe('/');
  });

  it('refuses a callback whose state differs from the stored one', async () => {
    const { exchanger, sessionStore, store, interactor } = setup({
      url: 'https://app.example.com/auth/callback?code=c&state=forged',
    });
    const result = await interactor.execute({ poolSelector: 'members' });
    const error = result.isErr() ? result.error : null;
    expect(error).toBeInstanceOf(WaldeAuthFlowError);
    expect((error as WaldeAuthFlowError).reason).toBe('oauth-state-mismatch');
    expect(exchanger.calls).toEqual([]);
    expect(sessionStore.read('members')).toBeNull();
    expect(store.read('members')).toBeNull();
  });

  it('refuses a callback when no transaction is stored, or the callback has no state', async () => {
    for (const options of [
      { url: 'https://app.example.com/auth/callback?code=c&state=state-1', transaction: null },
      { url: 'https://app.example.com/auth/callback?code=c' },
    ]) {
      const { exchanger, interactor } = setup(options);
      const result = await interactor.execute({ poolSelector: 'members' });
      expect(result.isErr() && (result.error as WaldeAuthFlowError).reason).toBe('oauth-state-mismatch');
      expect(exchanger.calls).toEqual([]);
    }
  });

  it('maps a provider error to oauth-denied carrying the provider description', async () => {
    const { exchanger, store, interactor } = setup({
      url:
        'https://app.example.com/auth/callback?error=invalid_request&error_description=PreSignUp+failed+with+error+Google+did+not+verify+this+email+address.&state=state-1',
    });
    const result = await interactor.execute({ poolSelector: 'members' });
    const error = result.isErr() ? (result.error as WaldeAuthFlowError) : null;
    expect(error?.reason).toBe('oauth-denied');
    expect(error?.message).toBe('PreSignUp failed with error Google did not verify this email address.');
    expect(error?.details).toEqual({
      providerError: 'invalid_request',
      providerMessage: 'PreSignUp failed with error Google did not verify this email address.',
    });
    expect(exchanger.calls).toEqual([]);
    expect(store.read('members')).toBeNull();
  });

  it('maps a cancelled sign-in without a description to oauth-denied', async () => {
    const { interactor } = setup({ url: 'https://app.example.com/auth/callback?error=access_denied' });
    const result = await interactor.execute({ poolSelector: 'members' });
    const error = result.isErr() ? (result.error as WaldeAuthFlowError) : null;
    expect(error?.reason).toBe('oauth-denied');
    expect(error?.message).toBe('Google sign-in was cancelled or refused.');
  });

  it('passes through the exchanger error and stores no session', async () => {
    const refused = new WaldeAuthFlowError('oauth-exchange-failed', 'refused');
    const { sessionStore, store, interactor } = setup({
      url: 'https://app.example.com/auth/callback?code=c&state=state-1',
      exchange: err(refused),
    });
    const result = await interactor.execute({ poolSelector: 'members' });
    expect(result.isErr() && result.error).toBe(refused);
    expect(sessionStore.read('members')).toBeNull();
    expect(store.read('members')).toBeNull();
  });

  it('answers oauth-exchange-failed for a callback with a matching state and no code', async () => {
    const { exchanger, interactor } = setup({ url: 'https://app.example.com/auth/callback?state=state-1' });
    const result = await interactor.execute({ poolSelector: 'members' });
    expect(result.isErr() && (result.error as WaldeAuthFlowError).reason).toBe('oauth-exchange-failed');
    expect(exchanger.calls).toEqual([]);
  });

  it('refuses a pool without Google and runs nothing outside a browser', async () => {
    const network = err(new WaldeNetworkError('unused', undefined));
    const staff = setup({ url: 'https://app.example.com/auth/callback?code=c&state=s', exchange: network });
    const staffResult = await staff.interactor.execute({ poolSelector: 'staff' });
    expect(staffResult.isErr() && staffResult.error).toBeInstanceOf(WaldeConfigurationError);

    const outside = setup({ url: null });
    const outsideResult = await outside.interactor.execute({ poolSelector: 'members' });
    expect(outsideResult.isErr() && outsideResult.error).toBeInstanceOf(WaldeUsageError);
    expect(outside.store.read('members')).not.toBeNull();
  });
});
