import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { EnvUserPoolDirectory } from '../env-user-pool-directory';

describe('EnvUserPoolDirectory', () => {
  it('parses WALDE_USER_POOLS once, resolves pools by name, and caches the parsed map', () => {
    let reads = 0;
    const directory = new EnvUserPoolDirectory(() => {
      reads += 1;
      return JSON.stringify([
        {
          name: 'staff',
          userPoolId: 'eu-central-1_staff123',
          region: 'eu-central-1',
          issuer: 'https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_staff123',
          clientId: 'staffclientid1234567890123',
        },
        {
          name: 'users',
          userPoolId: 'eu-central-1_users456',
          region: 'eu-central-1',
          issuer: 'https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_users456',
          clientId: 'usersclientid1234567890123',
        },
      ]);
    });

    const users = directory.resolve('users');
    expect(users.isOk()).toBe(true);
    expect(users.unwrap()).toEqual({
      name: 'users',
      userPoolId: 'eu-central-1_users456',
      region: 'eu-central-1',
      issuer: 'https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_users456',
      clientId: 'usersclientid1234567890123',
    });

    const staff = directory.resolve('staff');
    expect(staff.isOk()).toBe(true);
    expect(staff.unwrap().userPoolId).toBe('eu-central-1_staff123');
    expect(reads).toBe(1);

    const missing = directory.resolve('ghost');
    expect(missing.isErr()).toBe(true);
    expect(missing.error).toBeInstanceOf(WaldeConfigurationError);
    expect(missing.error.message).toContain('ghost');
    expect(missing.error.message).toContain('walde push');
  });

  it('returns WaldeConfigurationError when WALDE_USER_POOLS is missing, malformed, or omits any of the five fields', () => {
    const missing = new EnvUserPoolDirectory(() => undefined).resolve('users');
    expect(missing.isErr()).toBe(true);
    expect(missing.error).toBeInstanceOf(WaldeConfigurationError);
    expect(missing.error.message).toContain('WALDE_USER_POOLS');
    expect(missing.error.message).toContain('deploy path');

    const malformed = new EnvUserPoolDirectory(() => '{bad').resolve('users');
    expect(malformed.isErr()).toBe(true);
    expect(malformed.error).toBeInstanceOf(WaldeConfigurationError);

    const notArray = new EnvUserPoolDirectory(() => '{}').resolve('users');
    expect(notArray.isErr()).toBe(true);
    expect(notArray.error).toBeInstanceOf(WaldeConfigurationError);

    for (const omitted of ['name', 'userPoolId', 'region', 'issuer', 'clientId'] as const) {
      const entry: Record<string, string> = {
        name: 'users',
        userPoolId: 'eu-central-1_123',
        region: 'eu-central-1',
        issuer: 'https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_123',
        clientId: 'client123',
      };
      delete entry[omitted];
      const res = new EnvUserPoolDirectory(() => JSON.stringify([entry])).resolve('users');
      expect(res.isErr()).toBe(true);
      expect(res.error).toBeInstanceOf(WaldeConfigurationError);
      expect(res.error.message).toContain(omitted);
    }
  });
});
