import { describe, expect, it, vi } from 'vitest';

import { WaldeUnexpectedError } from '@/sdk/domain/errors';
import { CognitoJwksKeySource } from '../cognito-jwks-key-source';

describe('CognitoJwksKeySource', () => {
  const issuer = 'https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_abc123';

  it('fetches once, caches per issuer, and refetches unknown kid only after 60 seconds', async () => {
    let nowMs = 1_000;
    let keys = [{ kty: 'RSA', kid: 'k1', use: 'sig', alg: 'RS256', n: 'n1', e: 'AQAB' }];
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ keys }),
    }));
    const source = new CognitoJwksKeySource({ fetchFn, nowMs: () => nowMs });

    const first = await source.getKey({ poolName: 'users', issuer, kid: 'k1' });
    expect(first?.kid).toBe('k1');
    expect(fetchFn).toHaveBeenCalledWith(`${issuer}/.well-known/jwks.json`, { method: 'GET' });
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Cached hit
    const cached = await source.getKey({ poolName: 'users', issuer, kid: 'k1' });
    expect(cached?.kid).toBe('k1');
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Unknown kid within 60s -> no refetch
    keys = [...keys, { kty: 'RSA', kid: 'k2', use: 'sig', alg: 'RS256', n: 'n2', e: 'AQAB' }];
    nowMs += 59_999;
    expect(await source.getKey({ poolName: 'users', issuer, kid: 'k2' })).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Unknown kid at 60s -> refetches once
    nowMs += 1;
    const rotated = await source.getKey({ poolName: 'users', issuer, kid: 'k2' });
    expect(rotated?.kid).toBe('k2');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('throws WaldeUnexpectedError with the exact message when JWKS cannot be read', async () => {
    const failingNetwork = new CognitoJwksKeySource({
      fetchFn: async () => {
        throw new Error('ECONNREFUSED');
      },
      nowMs: () => 0,
    });
    await expect(
      failingNetwork.getKey({ poolName: 'users', issuer, kid: 'k1' }),
    ).rejects.toThrow(WaldeUnexpectedError);
    await expect(
      failingNetwork.getKey({ poolName: 'users', issuer, kid: 'k1' }),
    ).rejects.toThrow("The keys of the user pool 'users' could not be read.");

    const failingStatus = new CognitoJwksKeySource({
      fetchFn: async () => ({ ok: false, status: 503, json: async () => ({}) }),
      nowMs: () => 0,
    });
    await expect(
      failingStatus.getKey({ poolName: 'staff', issuer, kid: 'k1' }),
    ).rejects.toThrow("The keys of the user pool 'staff' could not be read.");
  });
});
