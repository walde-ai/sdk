import { describe, expect, it } from 'vitest';

import { WaldeAuthFlowError, WaldeNetworkError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import { FetchOAuthTokenExchanger } from '../fetch-oauth-token-exchanger';
import {
  type OAuthTransactionStorage,
  SessionStorageOAuthTransactionStore,
  oauthTransactionKey,
} from '../session-storage-oauth-transaction-store';
import { WindowBrowserNavigator } from '../window-browser-navigator';

class MapStorage implements OAuthTransactionStorage {
  readonly values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

describe('SessionStorageOAuthTransactionStore', () => {
  it('saves, reads, and deletes a pool transaction under walde.auth.<pool>.oauth', () => {
    const storage = new MapStorage();
    const store = new SessionStorageOAuthTransactionStore(storage);
    expect(store.available()).toBe(true);

    store.save('members', { state: 's', verifier: 'v', redirect: '/account' });
    expect(oauthTransactionKey('members')).toBe('walde.auth.members.oauth');
    expect(JSON.parse(storage.getItem('walde.auth.members.oauth') ?? '')).toEqual({
      state: 's',
      verifier: 'v',
      redirect: '/account',
    });
    expect(store.read('members')).toEqual({ state: 's', verifier: 'v', redirect: '/account' });
    expect(store.read('staff')).toBeNull();

    store.delete('members');
    expect(store.read('members')).toBeNull();
  });

  it('reads a corrupt entry as no transaction', () => {
    const storage = new MapStorage();
    const store = new SessionStorageOAuthTransactionStore(storage);
    for (const raw of ['not json', '[]', '{"state":"s"}', '{"state":"s","verifier":"v","redirect":7}']) {
      storage.setItem('walde.auth.members.oauth', raw);
      expect(store.read('members')).toBeNull();
    }
  });

  it('is unavailable without a storage', () => {
    const store = new SessionStorageOAuthTransactionStore(null);
    expect(store.available()).toBe(false);
    store.save('members', { state: 's', verifier: 'v', redirect: null });
    expect(store.read('members')).toBeNull();
  });
});

describe('WindowBrowserNavigator', () => {
  it('reads the location on every call and assigns the target', () => {
    const assigned: string[] = [];
    let href = 'https://app.example.com/a';
    const navigator = new WindowBrowserNavigator(() => ({
      get href() {
        return href;
      },
      assign: (url: string) => assigned.push(url),
    }));
    expect(navigator.currentUrl()).toBe('https://app.example.com/a');
    href = 'https://app.example.com/b';
    expect(navigator.currentUrl()).toBe('https://app.example.com/b');
    navigator.navigate('https://idp.example.com/authorize');
    expect(assigned).toEqual(['https://idp.example.com/authorize']);
  });

  it('has no URL outside a browser', () => {
    const navigator = new WindowBrowserNavigator(() => null);
    expect(navigator.currentUrl()).toBeNull();
    expect(() => navigator.navigate('https://x.example.com')).not.toThrow();
  });
});

describe('FetchOAuthTokenExchanger', () => {
  const EXCHANGE = {
    tokenUrl: 'https://w-site.auth.eu-west-1.amazoncognito.com/oauth2/token',
    clientId: 'client-1',
    code: 'the-code',
    verifier: 'v'.repeat(64),
    redirectUri: 'https://app.example.com/auth/callback',
  };

  it('posts the authorization_code grant as a form and maps the token response', async () => {
    const requests: Array<{ url: string; init: RequestInit | undefined }> = [];
    const exchanger = new FetchOAuthTokenExchanger(async (input, init) => {
      requests.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          id_token: 'id',
          access_token: 'access',
          refresh_token: 'refresh',
          expires_in: 3600,
          token_type: 'Bearer',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const result = await exchanger.exchange(EXCHANGE);

    expect(result.isOk() && result.value).toEqual({
      idToken: 'id',
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresIn: 3600,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe(EXCHANGE.tokenUrl);
    expect(requests[0].init?.method).toBe('POST');
    expect((requests[0].init?.headers as Record<string, string>)['Content-Type']).toBe(
      'application/x-www-form-urlencoded',
    );
    expect(Object.fromEntries(new URLSearchParams(String(requests[0].init?.body)))).toEqual({
      grant_type: 'authorization_code',
      client_id: 'client-1',
      code: 'the-code',
      redirect_uri: 'https://app.example.com/auth/callback',
      code_verifier: 'v'.repeat(64),
    });
  });

  it('maps a refused code to oauth-exchange-failed with the provider error', async () => {
    const exchanger = new FetchOAuthTokenExchanger(
      async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }),
    );
    const result = await exchanger.exchange(EXCHANGE);
    const error = result.isErr() ? result.error : null;
    expect(error).toBeInstanceOf(WaldeAuthFlowError);
    expect((error as WaldeAuthFlowError).reason).toBe('oauth-exchange-failed');
    expect(error?.details).toEqual({ providerError: 'invalid_grant', providerMessage: '', statusCode: 400 });
  });

  it('maps transport failures and 5xx answers to WaldeNetworkError', async () => {
    const offline = new FetchOAuthTokenExchanger(async () => {
      throw new TypeError('fetch failed');
    });
    const failing = new FetchOAuthTokenExchanger(async () => new Response('oops', { status: 503 }));
    const offlineResult = await offline.exchange(EXCHANGE);
    expect(offlineResult.isErr() && offlineResult.error).toBeInstanceOf(WaldeNetworkError);
    const failingResult = await failing.exchange(EXCHANGE);
    expect(failingResult.isErr() && failingResult.error).toBeInstanceOf(WaldeNetworkError);
  });

  it('refuses a success answer missing a token', async () => {
    const exchanger = new FetchOAuthTokenExchanger(
      async () => new Response(JSON.stringify({ id_token: 'id', access_token: 'a', expires_in: 3600 }), { status: 200 }),
    );
    const result = await exchanger.exchange(EXCHANGE);
    expect(result.isErr() && result.error).toBeInstanceOf(WaldeUnexpectedError);
  });
});
