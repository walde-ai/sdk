import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Credentials } from '@/sdk/domain/entities';
import { WaldeAuthenticationError, WaldeError, WaldeNetworkError, WaldeUnexpectedError } from '@/sdk/domain/errors';

import { BrowserCognitoTokenRefreshProvider } from '../browser-cognito-token-refresh-provider';
import { CognitoTokenRefreshProvider } from '../cognito-token-refresh-provider';
import { DefaultTokenProvider } from '../default-token-provider';

async function failureOf(refreshing: Promise<unknown>): Promise<WaldeError & { cause?: unknown }> {
  try {
    await refreshing;
  } catch (error) {
    return error as WaldeError;
  }
  throw new Error('expected the refresh to fail');
}

/** The provider over a client whose `send` does what `send` says. */
function nodeProvider(send: () => Promise<unknown>): CognitoTokenRefreshProvider {
  const provider = new CognitoTokenRefreshProvider('client-id', 'eu-central-1');
  (provider as unknown as { client: { send: typeof send } }).client = { send };
  return provider;
}

/** What the AWS SDK throws: the fields a request without an answer, and one with an answer, really carry. */
function awsError(fields: { message: string; name?: string; code?: string; httpStatusCode?: number }): Error {
  const { message, httpStatusCode, ...rest } = fields;
  return Object.assign(new Error(message), rest, {
    $metadata: { ...(httpStatusCode === undefined ? {} : { httpStatusCode }), attempts: 3, totalRetryDelay: 120 },
  });
}

const OFFLINE = awsError({ message: 'getaddrinfo ENOTFOUND cognito-idp.eu-central-1.amazonaws.com', code: 'ENOTFOUND' });

describe('CognitoTokenRefreshProvider', () => {
  it('reports a request without an answer as a network error that names and holds its cause', async () => {
    const error = await failureOf(nodeProvider(() => Promise.reject(OFFLINE)).refreshTokens('refresh'));

    expect(error).toBeInstanceOf(WaldeNetworkError);
    expect(error.message).toBe('Failed to refresh tokens: getaddrinfo ENOTFOUND cognito-idp.eu-central-1.amazonaws.com');
    expect(error.cause).toBe(OFFLINE);
  });

  it.each([
    awsError({ name: 'ResourceNotFoundException', message: 'User pool client c does not exist.', httpStatusCode: 400 }),
    awsError({ name: 'SyntaxError', message: 'Unexpected token \'<\', "<html>" is not valid JSON', httpStatusCode: 503 }),
  ])('reports an answer that is an error ($name) with its cause, not as a network error', async (thrown) => {
    const error = await failureOf(nodeProvider(() => Promise.reject(thrown)).refreshTokens('refresh'));

    expect(error).toBeInstanceOf(WaldeUnexpectedError);
    expect(error.message).toBe(`Failed to refresh tokens: ${thrown.message}`);
    expect(error.cause).toBe(thrown);
  });

  it('reports a refused refresh token as an authentication error', async () => {
    const refused = awsError({ name: 'NotAuthorizedException', message: 'Refresh Token has expired', httpStatusCode: 400 });

    const error = await failureOf(nodeProvider(() => Promise.reject(refused)).refreshTokens('refresh'));

    expect(error).toBeInstanceOf(WaldeAuthenticationError);
    expect(error.message).toBe('Refresh token has expired');
  });

  it('names what an answer without tokens misses', async () => {
    const error = await failureOf(nodeProvider(async () => ({})).refreshTokens('refresh'));

    expect(error).toBeInstanceOf(WaldeUnexpectedError);
    expect(error.message).toBe('No authentication result received from Cognito');
  });

  it('answers the new tokens and keeps a refresh token Cognito does not rotate', async () => {
    const provider = nodeProvider(async () => ({ AuthenticationResult: { AccessToken: 'access-2', IdToken: 'id-2' } }));

    expect(await provider.refreshTokens('refresh')).toEqual(new Credentials('access-2', 'refresh', 'id-2'));
  });
});

/** The real AWS client, so that a release of it which changes its errors fails here. */
describe('CognitoTokenRefreshProvider over the AWS client', () => {
  let server: http.Server;

  /** Points the client at a server of this test, and answers the error of a refresh. */
  async function failureAgainst(listener: http.RequestListener): Promise<WaldeError & { cause?: unknown }> {
    server = http.createServer(listener);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    vi.stubEnv('AWS_ENDPOINT_URL_COGNITO_IDENTITY_PROVIDER', `http://127.0.0.1:${port}`);
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
    return await failureOf(new CognitoTokenRefreshProvider('client-id', 'eu-central-1').refreshTokens('refresh'));
  }

  afterEach(async () => {
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('tells a dropped connection from an answer that is an error', async () => {
    const error = await failureAgainst((request) => request.socket.destroy());

    expect(error).toBeInstanceOf(WaldeNetworkError);
    expect(error.message).toMatch(/^Failed to refresh tokens: ./);
  });

  it.each([
    ['a page of a proxy', 503, 'text/html', '<html>', WaldeUnexpectedError],
    ['a service error', 400, 'application/x-amz-json-1.1', JSON.stringify({ __type: 'ResourceNotFoundException', message: 'No such client.' }), WaldeUnexpectedError],
    ['a refused refresh token', 400, 'application/x-amz-json-1.1', JSON.stringify({ __type: 'NotAuthorizedException', message: 'Refresh Token has expired' }), WaldeAuthenticationError],
  ])('does not take %s for a missing connection', async (_, status, contentType, body, expected) => {
    const error = await failureAgainst((request, response) => {
      request.resume();
      response.writeHead(status, { 'Content-Type': contentType, Connection: 'close' });
      response.end(body);
    });

    expect(error).toBeInstanceOf(expected);
  });
});

describe('BrowserCognitoTokenRefreshProvider', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** The failure once the library gave up; it retries every error for about six seconds. */
  async function failureWith(fetchImpl: () => Promise<Response>): Promise<WaldeError & { cause?: unknown }> {
    const fetchStub = vi.fn(fetchImpl);
    vi.stubGlobal('fetch', fetchStub);
    const failure = failureOf(new BrowserCognitoTokenRefreshProvider('client-id', 'eu-central-1_pool', 'eu-central-1').refreshTokens('refresh'));
    // The provider imports the library first, which the faked clock does not wait for.
    await vi.waitFor(() => expect(fetchStub).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(30_000);
    return await failure;
  }

  function cognitoAnswer(type: string, message: string): () => Promise<Response> {
    return async () => new Response(JSON.stringify({ __type: type, message }), { status: 400 });
  }

  it('reports a request without an answer as a network error that names and holds its cause', async () => {
    const error = await failureWith(async () => {
      throw new TypeError('Failed to fetch');
    });

    expect(error).toBeInstanceOf(WaldeNetworkError);
    expect(error.message).toBe('Failed to refresh tokens: Network error');
    expect(error.cause).toMatchObject({ message: 'Network error', code: 'NetworkError' });
  });

  it('reports an answer that is an error with its cause, not as a network error', async () => {
    const error = await failureWith(cognitoAnswer('ResourceNotFoundException', 'User pool client c does not exist.'));

    expect(error).toBeInstanceOf(WaldeUnexpectedError);
    expect(error.message).toBe('Failed to refresh tokens: User pool client c does not exist.');
  });

  it('reports a refused refresh token as an authentication error', async () => {
    const error = await failureWith(cognitoAnswer('NotAuthorizedException', 'Refresh Token has expired'));

    expect(error).toBeInstanceOf(WaldeAuthenticationError);
    expect(error.message).toBe('Refresh token has expired');
  });
});

describe('an admin request that needs a refresh without a connection', () => {
  it('fails with the network error and its cause, not with a request to log in', async () => {
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) - 3600 })).toString('base64url');
    const stored = new Credentials('access', 'refresh', `header.${payload}.signature`);
    const tokens = new DefaultTokenProvider(
      { retrieve: async () => stored, save: async () => undefined },
      nodeProvider(() => Promise.reject(OFFLINE)),
    );

    const error = await failureOf(tokens.getIdToken());

    expect(error).toBeInstanceOf(WaldeNetworkError);
    expect(error.message).toBe('Token refresh failed: Failed to refresh tokens: getaddrinfo ENOTFOUND cognito-idp.eu-central-1.amazonaws.com');
    expect(error.cause).toBe(OFFLINE);
  });
});
