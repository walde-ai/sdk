import { describe, it, expect, vi } from 'vitest';
import { createLoggingFetch } from '../logging-fetch';
import { AdminHttpClient } from '../admin-http-client';
import type { TokenProvider } from '@/sdk/domain/ports/in/token-provider';

describe('createLoggingFetch', () => {
  it('relays to the network and warns once per URL when a worker is present', async () => {
    const inner = vi.fn(async () => new Response('{}', { status: 200 }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const loggingFetch = createLoggingFetch({ innerFetch: inner, isWorkerPresent: () => true });

    await loggingFetch('https://api.alpha.walde.ai/v1/chats');
    await loggingFetch('https://api.alpha.walde.ai/v1/chats');

    expect(inner).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith('[walde-sdk] direct network request (not mediated): https://api.alpha.walde.ai/v1/chats');
    warn.mockRestore();
  });

  it('suppresses the warning for allowlisted URLs (Cognito IdP domains by default)', async () => {
    const inner = vi.fn(async () => new Response('{}', { status: 200 }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const loggingFetch = createLoggingFetch({ innerFetch: inner, isWorkerPresent: () => true });

    await loggingFetch('https://cognito-idp.eu-central-1.amazonaws.com/');

    expect(inner).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('honors a custom allowlist', async () => {
    const inner = vi.fn(async () => new Response('{}', { status: 200 }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const loggingFetch = createLoggingFetch({
      innerFetch: inner,
      isWorkerPresent: () => true,
      allowlist: [/^https:\/\/api\.alpha\.walde\.ai\/allowed/],
    });

    await loggingFetch('https://api.alpha.walde.ai/allowed/x');
    await loggingFetch('https://api.alpha.walde.ai/other');

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('[walde-sdk] direct network request (not mediated): https://api.alpha.walde.ai/other');
    warn.mockRestore();
  });

  it('logs a single notice once per session when no worker is present', async () => {
    const inner = vi.fn(async () => new Response('{}', { status: 200 }));
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const loggingFetch = createLoggingFetch({ innerFetch: inner, isWorkerPresent: () => false });

    await loggingFetch('https://api.alpha.walde.ai/v1/chats');
    await loggingFetch('https://api.alpha.walde.ai/v1/projects');
    await loggingFetch('https://api.alpha.walde.ai/v1/sites');

    expect(inner).toHaveBeenCalledTimes(3);
    expect(info).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
    info.mockRestore();
    warn.mockRestore();
  });
});

describe('fetchImpl threading', () => {
  it('AdminHttpClient relays through the injected fetch implementation', async () => {
    const tokenProvider: TokenProvider = {
      getIdToken: async () => 'id-token',
      getAccessToken: async () => 'access-token',
    };
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ payload: {}, metadata: {} }), { status: 200 }));
    const client = new AdminHttpClient('https://api.alpha.walde.ai', tokenProvider, fetchImpl);

    await client.get('/v1/chats');

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe('https://api.alpha.walde.ai/v1/chats');
    expect((init as RequestInit | undefined)?.headers).toMatchObject({ Authorization: 'Bearer id-token' });
  });
});
