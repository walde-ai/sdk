import { describe, expect, it, vi } from 'vitest';

import { Credentials } from '@/sdk/domain/entities';

import { MakeWaldeAdmin } from '../make-walde-admin-browser';

describe('MakeWaldeAdmin for the browser', () => {
  it('renews expired tokens through the provider of the application', async () => {
    const expired = new Credentials('access-old', 'refresh', 'id-old');
    const renewed = new Credentials('access-new', 'refresh', 'id-new');
    const save = vi.fn(async () => undefined);
    const refreshTokens = vi.fn(async () => renewed);
    const fetchImpl = vi.fn(async (_input: unknown, _init?: RequestInit) =>
      new Response(JSON.stringify({ projects: [] }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const admin = MakeWaldeAdmin({
      credentialsProvider: { retrieve: async () => expired, save },
      tokenRefreshProvider: { refreshTokens },
      endpoint: 'https://api.test',
      wsEndpoint: 'wss://ws.test',
      clientId: 'client',
      region: 'eu-central-1',
      userPoolId: 'eu-central-1_pool',
      fetchImpl,
    });

    await admin.projects().list().resolve();

    expect(refreshTokens).toHaveBeenCalledWith('refresh');
    expect(save).toHaveBeenCalledWith(renewed);
    expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe('Bearer id-new');
  });
});
