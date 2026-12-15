import { describe, expect, it, vi } from 'vitest';

import { none, some } from '@/std';
import { WaldeNetworkError } from '@/sdk/domain/errors';
import type { ICloudApiTokenSource } from '@/sdk/domain/ports/out/cloud-api-token-source';
import type { FrontendHttpClient } from '@/sdk/infra/adapters/frontend-http-client';
import { CloudFuture } from '../cloud-api-future';

describe('CloudFuture / CloudApiCallFuture token attachment and 401 mapping', () => {
  it('sends GET with Authorization header and no body for a no-input API that has a token', async () => {
    const get = vi.fn(async () => ({ payload: { items: ['a'] }, metadata: {} }));
    const post = vi.fn();
    const httpClient = { get, post } as unknown as FrontendHttpClient;
    const tokenSource: ICloudApiTokenSource = {
      getToken: vi.fn(async () => some('id-token-123')),
    };

    const api = new CloudFuture(httpClient, tokenSource).api() as unknown as {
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
      getToken: vi.fn(async () => some('id-token-456')),
    };

    const api = new CloudFuture(httpClient, tokenSource).api() as unknown as {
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
      getToken: vi.fn(async () => none()),
    };

    const api = new CloudFuture(httpClient, tokenSource).api() as unknown as {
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
      getToken: vi.fn(async () => none()),
    };

    const api = new CloudFuture(httpClient, tokenSource).api() as unknown as {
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
