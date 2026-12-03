import { describe, it, expect } from 'vitest';

import { RunTokenRefreshProvider } from '../run-token-refresh-provider';
import { AutoTokenRefreshProvider } from '../auto-token-refresh-provider';

function mintRunToken(): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ type: 'run', sub: 'tenant-1' })).toString('base64url');
  return `${header}.${payload}.`;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('RunTokenRefreshProvider (the platform refresh route client)', () => {
  it('POSTs the presented token as the bearer and maps the single-field response into the Credentials triple', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string, init: RequestInit): Promise<Response> => {
      calls.push({ url, init });
      return jsonResponse(200, { payload: { runToken: 're-minted-token' }, metadata: {} });
    }) as unknown as typeof fetch;
    const provider = new RunTokenRefreshProvider({ endpoint: 'https://api.alpha.walde.ai/', fetchImpl });

    const credentials = await provider.refreshTokens('presented-token');

    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe('https://api.alpha.walde.ai/v1/runs/token/refresh');
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer presented-token');
    expect(credentials.accessToken).toBe('re-minted-token');
    expect(credentials.refreshToken).toBe('re-minted-token');
    expect(credentials.idToken).toBe('re-minted-token');
  });

  it('throws the route message on a typed rejection', async () => {
    const fetchImpl = (async (): Promise<Response> =>
      jsonResponse(401, { payload: { code: 'expired', message: 'Token has expired' }, metadata: {} })) as unknown as typeof fetch;
    const provider = new RunTokenRefreshProvider({ endpoint: 'https://api.alpha.walde.ai', fetchImpl });

    await expect(provider.refreshTokens('presented-token')).rejects.toThrow(
      'Run token refresh failed (401): Token has expired',
    );
  });

  it('throws when the response carries no runToken', async () => {
    const fetchImpl = (async (): Promise<Response> => jsonResponse(200, { payload: {}, metadata: {} })) as unknown as typeof fetch;
    const provider = new RunTokenRefreshProvider({ endpoint: 'https://api.alpha.walde.ai', fetchImpl });

    await expect(provider.refreshTokens('presented-token')).rejects.toThrow('missing runToken');
  });
});

describe('AutoTokenRefreshProvider (the credentials-kind dispatch)', () => {
  it('routes a run-type JWT to the platform refresh route', async () => {
    const calls: Array<{ url: string }> = [];
    const fetchImpl = (async (url: string): Promise<Response> => {
      calls.push({ url });
      return jsonResponse(200, { payload: { runToken: 're-minted-token' }, metadata: {} });
    }) as unknown as typeof fetch;
    const provider = new AutoTokenRefreshProvider({
      endpoint: 'https://api.alpha.walde.ai',
      clientId: 'client-id',
      region: 'eu-central-1',
      fetchImpl,
    });

    const credentials = await provider.refreshTokens(mintRunToken());

    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe('https://api.alpha.walde.ai/v1/runs/token/refresh');
    expect(credentials.accessToken).toBe('re-minted-token');
  });

  it('routes a non-run credential to the Cognito path, never the platform route', async () => {
    const calls: Array<{ url: string }> = [];
    const fetchImpl = (async (url: string): Promise<Response> => {
      calls.push({ url });
      return jsonResponse(200, { payload: { runToken: 'never' }, metadata: {} });
    }) as unknown as typeof fetch;
    const provider = new AutoTokenRefreshProvider({
      endpoint: 'https://api.alpha.walde.ai',
      clientId: 'client-id',
      region: 'eu-central-1',
      fetchImpl,
    });

    // An opaque Cognito refresh token dispatches to the Cognito client,
    // which cannot succeed in a test environment — the assertion is the
    // dispatch: the platform route was never consulted.
    await expect(provider.refreshTokens('opaque-cognito-refresh-token')).rejects.toThrow();
    expect(calls.length).toBe(0);
  });
});
