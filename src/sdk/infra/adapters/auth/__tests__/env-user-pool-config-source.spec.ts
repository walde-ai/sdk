import { describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { EnvUserPoolConfigSource } from '../env-user-pool-config-source';

describe('EnvUserPoolConfigSource', () => {
  const validEntry = {
    name: 'users',
    userPoolId: 'eu-central-1_abc123',
    region: 'eu-central-1',
    issuer: 'https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_abc123',
    clientId: 'client-123',
  };

  it('parses WALDE_USER_POOLS once and returns the five members for a pool', () => {
    const readEnv = vi.fn(() => JSON.stringify([validEntry]));
    const source = new EnvUserPoolConfigSource(readEnv);

    expect(source.getPool('users')).toEqual(validEntry);
    expect(source.getPool('users')).toEqual(validEntry);
    expect(readEnv).toHaveBeenCalledTimes(1);
  });

  it('refuses missing, malformed, or non-array WALDE_USER_POOLS', () => {
    expect(() => new EnvUserPoolConfigSource(() => undefined).getPool('users')).toThrow(
      WaldeConfigurationError,
    );
    expect(() => new EnvUserPoolConfigSource(() => 'not-json').getPool('users')).toThrow(
      'WALDE_USER_POOLS',
    );
    expect(() => new EnvUserPoolConfigSource(() => '{}').getPool('users')).toThrow(
      'WALDE_USER_POOLS',
    );
  });

  it.each(['name', 'userPoolId', 'region', 'issuer', 'clientId'] as const)(
    'refuses an entry missing required member %s',
    (missingField) => {
      const broken = { ...validEntry };
      delete broken[missingField];
      const source = new EnvUserPoolConfigSource(() => JSON.stringify([broken]));
      expect(() => source.getPool('users')).toThrow(WaldeConfigurationError);
      expect(() => source.getPool('users')).toThrow(missingField);
    },
  );

  it('refuses a lookup for a pool not listed in WALDE_USER_POOLS', () => {
    const source = new EnvUserPoolConfigSource(() => JSON.stringify([]));
    expect(() => source.getPool('users')).toThrow(WaldeConfigurationError);
    expect(() => source.getPool('users')).toThrow('users');
  });
});
