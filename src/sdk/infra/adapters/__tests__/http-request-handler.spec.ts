import { describe, expect, it } from 'vitest';

import { WaldeAuthenticationError, WaldeError, WaldeNetworkError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import { CoreHttpRequestHandler, type FetchImplementation } from '../http-request-handler';

const BASE_URL = 'https://site.example';
const JSON_HEADERS = { 'Content-Type': 'application/json' };

async function failureOf(fetchImpl: FetchImplementation, body?: unknown): Promise<WaldeError & { cause?: unknown }> {
  try {
    await new CoreHttpRequestHandler(BASE_URL, fetchImpl).post('/items', body);
  } catch (error) {
    return error as WaldeError;
  }
  throw new Error('expected the request to fail');
}

/** A 200 whose body breaks off after its first bytes, as a lost connection leaves it. */
function brokenOff(): Response {
  let sent = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller): void {
      if (sent) {
        controller.error(new TypeError('terminated'));
        return;
      }
      sent = true;
      controller.enqueue(new TextEncoder().encode('{"items": ['));
    },
  });
  return new Response(body, { status: 200, headers: JSON_HEADERS });
}

describe('CoreHttpRequestHandler', () => {
  it('reports a request that reached no server as a network error with the cause and no status', async () => {
    const offline = new TypeError('Failed to fetch');

    const error = await failureOf(async () => {
      throw offline;
    });

    expect(error).toBeInstanceOf(WaldeNetworkError);
    expect(error.message).toBe('HTTP request failed');
    expect(error.cause).toBe(offline);
    expect(error.details).toEqual({ url: `${BASE_URL}/items` });
  });

  it('reports an answer that breaks off as a network error without a status', async () => {
    const error = await failureOf(async () => brokenOff());

    expect(error).toBeInstanceOf(WaldeNetworkError);
    expect(error.message).toBe('HTTP request failed');
    expect(error.cause).toEqual(new TypeError('terminated'));
    expect(error.details).toEqual({ url: `${BASE_URL}/items` });
  });

  it('wraps a rejection that is not an error', async () => {
    const error = await failureOf(async () => {
      throw 'offline';
    });

    expect(error).toBeInstanceOf(WaldeNetworkError);
    expect(error.cause).toEqual(new Error('offline'));
  });

  it('keeps the status, the message, and the body of a failing answer', async () => {
    const error = await failureOf(
      async () => new Response(JSON.stringify({ metadata: { error: 'Down' } }), { status: 503, statusText: 'Service Unavailable' }),
    );

    expect(error).toBeInstanceOf(WaldeNetworkError);
    expect(error.message).toBe(`HTTP 503: Service Unavailable for ${BASE_URL}/items`);
    expect(error.details).toEqual({
      statusCode: 503,
      statusMessage: 'Service Unavailable',
      url: `${BASE_URL}/items`,
      response: { metadata: { error: 'Down' } },
    });
  });

  it.each([
    ['30', { retryAfterSeconds: 30 }],
    ['Wed, 30 Dec 2026 10:00:00 GMT', {}],
    ['', {}],
  ])('adds the seconds of the Retry-After %j', async (value, added) => {
    const error = await failureOf(async () => new Response(null, { status: 503, statusText: 'Busy', headers: { 'Retry-After': value } }));

    expect(error.details).toEqual({ statusCode: 503, statusMessage: 'Busy', url: `${BASE_URL}/items`, response: null, ...added });
  });

  it.each([
    ['an answer that is not the JSON it claims to be', async (): Promise<Response> => new Response('{"items"', { status: 200, headers: JSON_HEADERS }), undefined, SyntaxError],
    ['a body that cannot be serialized', async (): Promise<Response> => new Response('{}', { headers: JSON_HEADERS }), { count: 1n }, TypeError],
    ['an error the injected fetch classified', async (): Promise<Response> => { throw new WaldeAuthenticationError('Refused'); }, undefined, WaldeAuthenticationError],
  ])('does not blame the network for %s', async (_, fetchImpl, body, cause) => {
    const error = await failureOf(fetchImpl, body);

    expect(error).toBeInstanceOf(WaldeUnexpectedError);
    expect(error.message).toBe('HTTP request failed');
    expect(error.cause).toBeInstanceOf(cause);
  });
});
