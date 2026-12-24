import { describe, expect, it, vi } from 'vitest';

import { err, none, ok, some } from '@/std';
import { WaldeCloudApiError, WaldeNetworkError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import type { ICloudApiPathSource } from '@/sdk/domain/ports/out/cloud-api-path-source';
import type { ICloudApiTokenSource } from '@/sdk/domain/ports/out/cloud-api-token-source';
import type { FrontendHttpClient } from '@/sdk/infra/adapters/frontend-http-client';
import { CloudFuture } from '../cloud-api-future';

/** A site whose APIs declare no path. */
const AT_THEIR_NAMES: ICloudApiPathSource = { pathOf: async (apiName) => ok(apiName) };

describe('CloudFuture / CloudApiCallFuture token attachment and 401 mapping', () => {
  it('sends GET with Authorization header and no body for a no-input API that has a token', async () => {
    const get = vi.fn(async () => ({ payload: { items: ['a'] }, metadata: {} }));
    const post = vi.fn();
    const httpClient = { get, post } as unknown as FrontendHttpClient;
    const tokenSource: ICloudApiTokenSource = {
      getToken: vi.fn(async () => ok(some('id-token-123'))),
    };

    const api = new CloudFuture(httpClient, tokenSource, AT_THEIR_NAMES).api() as unknown as {
      getMyCart: () => { resolve: () => Promise<{ isOk(): boolean; unwrap(): unknown }> };
    };
    const result = await api.getMyCart().resolve();

    expect(result.isOk()).toBe(true);
    expect(result.unwrap()).toEqual({ items: ['a'] });
    expect(tokenSource.getToken).toHaveBeenCalledWith('get-my-cart');
    expect(get).toHaveBeenCalledWith('/_walde/api/get-my-cart', {
      Authorization: 'Bearer id-token-123',
    });
    expect(post).not.toHaveBeenCalled();
  });

  it('sends POST with input body and Authorization header for an API with input', async () => {
    const get = vi.fn();
    const post = vi.fn(async () => ({ payload: { saved: true }, metadata: {} }));
    const httpClient = { get, post } as unknown as FrontendHttpClient;
    const tokenSource: ICloudApiTokenSource = {
      getToken: vi.fn(async () => ok(some('id-token-456'))),
    };

    const api = new CloudFuture(httpClient, tokenSource, AT_THEIR_NAMES).api() as unknown as {
      addCartItem: (input: { sku: string }) => { resolve: () => Promise<{ isOk(): boolean; unwrap(): unknown }> };
    };
    const result = await api.addCartItem({ sku: 'book-1' }).resolve();

    expect(result.isOk()).toBe(true);
    expect(result.unwrap()).toEqual({ saved: true });
    expect(post).toHaveBeenCalledWith(
      '/_walde/api/add-cart-item',
      { sku: 'book-1' },
      { Authorization: 'Bearer id-token-456' },
    );
    expect(get).not.toHaveBeenCalled();
  });

  it('sends GET without headers when no token is returned', async () => {
    const get = vi.fn(async () => ({ payload: { ok: true }, metadata: {} }));
    const httpClient = { get, post: vi.fn() } as unknown as FrontendHttpClient;
    const tokenSource: ICloudApiTokenSource = {
      getToken: vi.fn(async () => ok(none())),
    };

    const api = new CloudFuture(httpClient, tokenSource, AT_THEIR_NAMES).api() as unknown as {
      getCatalog: () => { resolve: () => Promise<{ isOk(): boolean; unwrap(): unknown }> };
    };
    const result = await api.getCatalog().resolve();

    expect(result.isOk()).toBe(true);
    expect(get).toHaveBeenCalledWith('/_walde/api/get-catalog', undefined);
  });

  it('maps raw API Gateway 401 {"message":"Unauthorized"} to the fixed unauthorized message without retrying, and preserves Walde error envelopes', async () => {
    const get = vi.fn(async () => {
      throw new WaldeNetworkError('HTTP 401: Unauthorized', new Error('HTTP 401'), {
        statusCode: 401,
        response: { message: 'Unauthorized' },
      });
    });
    const httpClient = { get, post: vi.fn() } as unknown as FrontendHttpClient;
    const tokenSource: ICloudApiTokenSource = {
      getToken: vi.fn(async () => ok(none())),
    };

    const api = new CloudFuture(httpClient, tokenSource, AT_THEIR_NAMES).api() as unknown as {
      getMyCart: () => { resolve: () => Promise<{ isErr(): boolean; unwrapErr(): string }> };
    };
    const gateway401 = await api.getMyCart().resolve();

    expect(gateway401.isErr()).toBe(true);
    expect(gateway401.unwrapErr()).toBe(
      'Unauthorized: a valid session is required to call this API.',
    );
    expect(get).toHaveBeenCalledTimes(1);

    // Envelope error on 403 preserves metadata.error
    get.mockRejectedValueOnce(
      new WaldeNetworkError('HTTP 403: Forbidden', new Error('HTTP 403'), {
        statusCode: 403,
        response: {
          payload: {},
          metadata: { error: 'Forbidden: Only the owner may read it.' },
        },
      }),
    );
    const forbidden = await api.getMyCart().resolve();
    expect(forbidden.isErr()).toBe(true);
    expect(forbidden.unwrapErr()).toBe('Forbidden: Only the owner may read it.');
  });
});

type DetailedCall = {
  resolve: () => Promise<{ isErr(): boolean; unwrapErr(): unknown }>;
  resolveDetailed: () => Promise<{ isOk(): boolean; isErr(): boolean; unwrap(): unknown; unwrapErr(): WaldeCloudApiError }>;
};

function apiWith(get: () => Promise<unknown>): { failTask: () => DetailedCall } {
  const httpClient = { get: vi.fn(get), post: vi.fn() } as unknown as FrontendHttpClient;
  const tokenSource: ICloudApiTokenSource = { getToken: vi.fn(async () => ok(none())) };
  return new CloudFuture(httpClient, tokenSource, AT_THEIR_NAMES).api() as unknown as { failTask: () => DetailedCall };
}

const internalError500 = (): WaldeNetworkError =>
  new WaldeNetworkError('HTTP 500: Internal Server Error', new Error('HTTP 500'), {
    statusCode: 500,
    response: {
      payload: {},
      metadata: {
        error: 'Internal error (error id Bx7c1hzGliAEJ0Q=)',
        errorId: 'Bx7c1hzGliAEJ0Q=',
        reason: 'example',
      },
    },
  });

describe('CloudApiCallFuture keeps the envelope error fields (#1882)', () => {
  it('resolveDetailed keeps errorId, the status, and the whole metadata of a 500 envelope', async () => {
    const api = apiWith(async () => {
      throw internalError500();
    });

    const result = await api.failTask().resolveDetailed();

    expect(result.isErr()).toBe(true);
    const failure = result.unwrapErr();
    expect(failure).toBeInstanceOf(WaldeCloudApiError);
    expect(failure.message).toBe('Internal error (error id Bx7c1hzGliAEJ0Q=)');
    expect(failure.errorId).toBe('Bx7c1hzGliAEJ0Q=');
    expect(failure.statusCode).toBe(500);
    expect(failure.metadata).toEqual({
      error: 'Internal error (error id Bx7c1hzGliAEJ0Q=)',
      errorId: 'Bx7c1hzGliAEJ0Q=',
      reason: 'example',
    });
  });

  it('resolve still answers the metadata.error string for the same failure', async () => {
    const api = apiWith(async () => {
      throw internalError500();
    });

    const result = await api.failTask().resolve();

    expect(result.isErr()).toBe(true);
    expect(result.unwrapErr()).toBe('Internal error (error id Bx7c1hzGliAEJ0Q=)');
  });

  it('reads the code of a 500: misconfigured for a task that cannot run as deployed (#1942)', async () => {
    const api = apiWith(async () => {
      throw new WaldeNetworkError('HTTP 500: Internal Server Error', new Error('HTTP 500'), {
        statusCode: 500,
        response: { payload: {}, metadata: { error: 'Task misconfigured (error id id-2)', errorId: 'id-2', code: 'misconfigured' } },
      });
    });

    const failure = (await api.failTask().resolveDetailed()).unwrapErr();

    expect(failure.message).toBe('Task misconfigured (error id id-2)');
    expect(failure.code).toBe('misconfigured');
    expect(failure.errorId).toBe('id-2');
    expect((await apiWith(async () => { throw internalError500(); }).failTask().resolveDetailed()).unwrapErr().code).toBeUndefined();
  });

  it('keeps errorId of an envelope error answered with a 2xx status', async () => {
    const api = apiWith(async () => ({ payload: {}, metadata: { error: 'Broken', errorId: 'id-1' } }));

    const failure = (await api.failTask().resolveDetailed()).unwrapErr();

    expect(failure.message).toBe('Broken');
    expect(failure.errorId).toBe('id-1');
    expect(failure.statusCode).toBeUndefined();
  });

  it('answers a 400 refusal without an id, and ignores a non-string errorId', async () => {
    const api = apiWith(async () => {
      throw new WaldeNetworkError('HTTP 400: Bad Request', new Error('HTTP 400'), {
        statusCode: 400,
        response: { payload: {}, metadata: { error: 'Invalid input: name is required', errorId: 42 } },
      });
    });

    const failure = (await api.failTask().resolveDetailed()).unwrapErr();

    expect(failure.message).toBe('Invalid input: name is required');
    expect(failure.errorId).toBeUndefined();
    expect(failure.statusCode).toBe(400);
  });

  it('answers a raw gateway 401 and a body-less network failure with the status and empty metadata', async () => {
    const unauthorized = apiWith(async () => {
      throw new WaldeNetworkError('HTTP 401: Unauthorized', new Error('HTTP 401'), {
        statusCode: 401,
        response: { message: 'Unauthorized' },
      });
    });
    const gateway = (await unauthorized.failTask().resolveDetailed()).unwrapErr();
    expect(gateway.message).toBe('Unauthorized: a valid session is required to call this API.');
    expect(gateway.statusCode).toBe(401);
    expect(gateway.errorId).toBeUndefined();
    expect(gateway.metadata).toEqual({});

    const badGateway = apiWith(async () => {
      throw new WaldeNetworkError('HTTP 502: Bad Gateway for /x', new Error('HTTP 502'), {
        statusCode: 502,
        response: null,
      });
    });
    const failure = (await badGateway.failTask().resolveDetailed()).unwrapErr();
    expect(failure.message).toBe('HTTP 502: Bad Gateway for /x');
    expect(failure.statusCode).toBe(502);
    // An answer, even a failing one, is no `cause`: that member tells an unreachable site.
    expect(gateway.cause).toBeUndefined();
    expect(failure.cause).toBeUndefined();
  });

  it.each([
    ['a network error', new WaldeNetworkError('HTTP request failed', new TypeError('Failed to fetch'), { url: '/x' })],
    ['an unreadable answer', new WaldeUnexpectedError('HTTP request failed', new SyntaxError('Unexpected end of JSON input'))],
  ])('keeps %s of the call itself as the cause, without a status', async (_, thrown) => {
    const api = apiWith(async () => {
      throw thrown;
    });

    const failure = (await api.failTask().resolveDetailed()).unwrapErr();

    expect(failure.message).toBe('HTTP request failed');
    expect(failure.cause).toBe(thrown);
    expect(failure.statusCode).toBeUndefined();
    expect((await api.failTask().resolve()).unwrapErr()).toBe('HTTP request failed');
  });

  it('sends nothing when the token source fails, and answers its error as the cause', async () => {
    const offline = new WaldeNetworkError('HTTP request failed', new TypeError('Failed to fetch'));
    const get = vi.fn();
    const post = vi.fn();
    const api = new CloudFuture(
      { get, post } as unknown as FrontendHttpClient,
      { getToken: async () => err(offline) },
      AT_THEIR_NAMES,
    ).api() as unknown as { failTask: (input?: unknown) => DetailedCall };

    const failure = (await api.failTask().resolveDetailed()).unwrapErr();

    expect(failure).toBeInstanceOf(WaldeCloudApiError);
    expect(failure.cause).toBe(offline);
    expect((await api.failTask({ id: '1' }).resolve()).unwrapErr()).toBe('HTTP request failed');
    expect(get).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('resolveDetailed answers the payload on success', async () => {
    const api = apiWith(async () => ({ payload: { done: true }, metadata: {} }));

    const result = await api.failTask().resolveDetailed();

    expect(result.isOk()).toBe(true);
    expect(result.unwrap()).toEqual({ done: true });
  });
});

describe('CloudApiCallFuture and the path of the API (#2045)', () => {
  const noToken: ICloudApiTokenSource = { getToken: async () => ok(none()) };

  it('calls the path the API declares, asked by its name', async () => {
    const post = vi.fn(async () => ({ payload: { id: '1' }, metadata: {} }));
    const get = vi.fn(async () => ({ payload: {}, metadata: {} }));
    const pathOf = vi.fn(async () => ok('orders/status'));
    const api = new CloudFuture({ get, post } as unknown as FrontendHttpClient, noToken, { pathOf }).api() as unknown as { getOrderStatus: (input?: unknown) => DetailedCall };

    expect((await api.getOrderStatus({ id: '1' }).resolve()).isErr()).toBe(false);
    await api.getOrderStatus().resolve();

    expect(pathOf).toHaveBeenCalledWith('get-order-status');
    expect(post).toHaveBeenCalledWith('/_walde/api/orders/status', { id: '1' }, undefined);
    expect(get).toHaveBeenCalledWith('/_walde/api/orders/status', undefined);
  });

  it('sends nothing when the path cannot be read, and answers that error as the cause', async () => {
    const offline = new WaldeNetworkError('HTTP 503: Service Unavailable', new Error('HTTP 503'), { statusCode: 503 });
    const [get, post] = [vi.fn(), vi.fn()];
    const api = new CloudFuture({ get, post } as unknown as FrontendHttpClient, noToken, { pathOf: async () => err(offline) }).api() as unknown as { failTask: (input?: unknown) => DetailedCall };

    expect((await api.failTask({ id: '1' }).resolveDetailed()).unwrapErr().cause).toBe(offline);
    expect(get).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
});
