import { describe, expect, it, vi } from 'vitest';

import { err } from '@/std';
import { Credentials } from '@/sdk/domain/entities';
import type { TokenRefreshProvider } from '@/sdk/domain/ports/out/token-refresh-provider';
import { CognitoTokenRefreshProvider } from '@/sdk/infra/adapters/cognito-token-refresh-provider';
import { MakeWaldeAdmin } from '@/sdk/make-walde-admin';

function token(secondsLeft: number): string {
  return `e30.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + secondsLeft })).toString('base64url')}.sig`;
}

const EXPIRING = new Credentials(token(60), 'refresh', token(60));
const NOBODY = new Credentials('', '', '');

/** The real Cognito provider over a client whose `send` throws this. */
function cognitoThat(thrown: Error): TokenRefreshProvider {
  const provider = new CognitoTokenRefreshProvider('client-id', 'eu-central-1');
  (provider as unknown as { client: unknown }).client = { send: () => Promise.reject(thrown) };
  return provider;
}

function awsError({ name, message, httpStatusCode }: { name: string; message: string; httpStatusCode?: number }): Error {
  return Object.assign(new Error(message), { name, $metadata: { httpStatusCode } });
}

const REFUSED = cognitoThat(awsError({ name: 'NotAuthorizedException', message: 'Invalid Refresh Token', httpStatusCode: 400 }));
const OFFLINE = cognitoThat(awsError({ name: 'Error', message: 'getaddrinfo ENOTFOUND cognito' }));

function credentialsOf(stored: Credentials, tokenRefreshProvider: TokenRefreshProvider) {
  return MakeWaldeAdmin({
    credentialsProvider: { retrieve: async () => stored, save: vi.fn() },
    tokenRefreshProvider,
    endpoint: 'http://api.test',
  }).credentials();
}

type Chain = ReturnType<typeof credentialsOf>;

describe('the failure of a step of credentials()', () => {
  const STEPS: readonly (readonly [string, (chain: Chain) => ReturnType<Chain['get']> | ReturnType<Chain['getToken']>])[] = [
    ['get', (chain) => chain.get()],
    ['getToken', (chain) => chain.getToken()],
    ['refresh', (chain) => chain.refresh()],
  ];

  describe.each(STEPS)('%s', (_name, step) => {
    async function failureOf(stored: Credentials, provider: TokenRefreshProvider) {
      const result = await step(credentialsOf(stored, provider)).resolve();
      if (result.isErr()) return result;
      throw new Error('expected the step to fail');
    }

    it('says by its code that the refresh token is refused', async () => {
      const failure = await failureOf(EXPIRING, REFUSED);
      expect(failure.code).toBe('refresh-token-refused');
      expect(failure.error).toBe('Refresh token has expired');
    });

    it('has the code other for a failure that a new sign-in does not mend', async () => {
      const failure = await failureOf(EXPIRING, OFFLINE);
      expect(failure.code).toBe('other');
      expect(failure.error).toBe('Failed to refresh tokens: getaddrinfo ENOTFOUND cognito');
    });

    it('is for a reader of the text the failure without a code', async () => {
      const failure = await failureOf(EXPIRING, REFUSED);
      expect(failure).toStrictEqual(err('Refresh token has expired'));
      expect(failure.unwrapErr()).toBe('Refresh token has expired');
      expect(JSON.stringify(failure)).toBe(JSON.stringify(err('Refresh token has expired')));
      expect({ ...failure }).toEqual({ error: 'Refresh token has expired' });
    });
  });

  it('says by its code that nothing is stored', async () => {
    const given = await credentialsOf(NOBODY, REFUSED).getToken().resolve();
    const renewed = await credentialsOf(NOBODY, REFUSED).refresh().resolve();
    expect(given).toMatchObject({ error: 'No valid credentials available', code: 'no-credentials' });
    expect(renewed).toMatchObject({ error: 'No refresh token available', code: 'no-credentials' });
  });

  it('has the code other when the credentials provider of the caller fails', async () => {
    const chain = MakeWaldeAdmin({
      credentialsProvider: { retrieve: () => Promise.reject(new Error('locked')), save: vi.fn() },
      tokenRefreshProvider: REFUSED,
      endpoint: 'http://api.test',
    }).credentials();
    expect(await chain.get().resolve()).toMatchObject({ error: 'locked', code: 'other' });
  });
});
