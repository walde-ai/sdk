import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError, WaldeUsageError } from '@/sdk/domain/errors';
import { pkceChallengeOf } from '@/sdk/domain/entities/auth/oauth-pkce';
import { WebCryptoSrpCrypto } from '@/sdk/infra/adapters/auth/web-crypto-srp-crypto';
import { StartGoogleSignIn } from '../start-google-sign-in';
import {
  FakeNavigator,
  FakeTransactionStore,
  GOOGLE_POOL,
  PASSWORD_POOL,
  fakeManifestReader,
} from './google-sign-in-fakes';

const crypto = new WebCryptoSrpCrypto();

function setup(options: { url?: string | null; storeAvailable?: boolean } = {}) {
  const navigator = new FakeNavigator(options.url === undefined ? 'https://app.example.com/sign-in?redirect=%2Faccount' : options.url);
  const store = new FakeTransactionStore(options.storeAvailable ?? true);
  const interactor = new StartGoogleSignIn(
    fakeManifestReader([GOOGLE_POOL, PASSWORD_POOL]),
    store,
    navigator,
    crypto,
  );
  return { navigator, store, interactor };
}

describe('StartGoogleSignIn', () => {
  it('stores the PKCE transaction under the pool and navigates to the authorize URL', async () => {
    const { navigator, store, interactor } = setup();

    const result = await interactor.execute({ poolSelector: 'members', redirect: '/account' });

    expect(result.isOk()).toBe(true);
    const transaction = store.read('members');
    expect(transaction).not.toBeNull();
    expect(transaction?.verifier).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(transaction?.redirect).toBe('/account');

    expect(navigator.navigations).toHaveLength(1);
    const url = new URL(navigator.navigations[0]);
    expect(`${url.origin}${url.pathname}`).toBe(
      'https://w-site-1a2b3c4d.auth.eu-west-1.amazoncognito.com/oauth2/authorize',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      identity_provider: 'Google',
      response_type: 'code',
      client_id: 'members-client',
      redirect_uri: 'https://app.example.com/auth/callback',
      scope: 'openid email profile',
      state: transaction?.state,
      code_challenge: await pkceChallengeOf(crypto, transaction?.verifier ?? ''),
      code_challenge_method: 'S256',
    });
  });

  it('targets the default pool and stores no redirect when none is given', async () => {
    const { navigator, store, interactor } = setup();

    const result = await interactor.execute({ poolSelector: undefined, redirect: undefined });

    expect(result.isOk()).toBe(true);
    expect(store.read('members')?.redirect).toBeNull();
    expect(navigator.navigations).toHaveLength(1);
  });

  it('uses a fresh state and verifier on every start', async () => {
    const { store, interactor } = setup();
    await interactor.execute({ poolSelector: 'members', redirect: undefined });
    const first = store.read('members');
    await interactor.execute({ poolSelector: 'members', redirect: undefined });
    const second = store.read('members');
    expect(second?.state).not.toBe(first?.state);
    expect(second?.verifier).not.toBe(first?.verifier);
  });

  it('refuses a pool without a Google provider without navigating', async () => {
    const { navigator, store, interactor } = setup();

    const result = await interactor.execute({ poolSelector: 'staff', redirect: undefined });

    expect(result.isErr()).toBe(true);
    const error = result.isErr() ? result.error : null;
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    expect(error?.message).toBe('User pool "staff" has no Google identity provider.');
    expect(navigator.navigations).toEqual([]);
    expect(store.entries.size).toBe(0);
  });

  it('passes through the configuration error of a pool missing from the manifest', async () => {
    const { navigator, interactor } = setup();

    const result = await interactor.execute({ poolSelector: 'ghost', redirect: undefined });

    expect(result.isErr() && result.error).toBeInstanceOf(WaldeConfigurationError);
    expect(navigator.navigations).toEqual([]);
  });

  it('refuses to run outside a browser', async () => {
    for (const options of [{ url: null }, { storeAvailable: false }]) {
      const { navigator, interactor } = setup(options);
      const result = await interactor.execute({ poolSelector: 'members', redirect: undefined });
      expect(result.isErr() && result.error).toBeInstanceOf(WaldeUsageError);
      expect(navigator.navigations).toEqual([]);
    }
  });

  it('refuses a redirect that is not a same-origin path', async () => {
    for (const redirect of ['https://evil.com/', '//evil.com', 'account', 42]) {
      const { navigator, store, interactor } = setup();
      const result = await interactor.execute({ poolSelector: 'members', redirect });
      expect(result.isErr() && result.error).toBeInstanceOf(WaldeUsageError);
      expect(navigator.navigations).toEqual([]);
      expect(store.entries.size).toBe(0);
    }
  });
});
