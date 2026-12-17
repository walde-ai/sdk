import { describe, expect, it } from 'vitest';

import { none, ok, some } from '@/std';
import { WaldeIdentityProvider } from '@/sdk/domain/entities/identity-provider';
import { readPresetModule } from '@/sdk/domain/entities/preset-definition-reader';
import { WaldeUserGroup } from '@/sdk/domain/entities/user-group';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import { UserPoolDefinitionReader } from '@/sdk/domain/entities/user-pool-definition-reader';
import { WaldeAuthMeApi } from '../me-api';
import { WaldeAuthPreset } from '../auth-preset';

const FILE = '/project/dev/cloud/src/presets/auth.ts';
const poolReader = new UserPoolDefinitionReader();

describe('WaldeAuthPreset, default form', () => {
  class Auth extends WaldeAuthPreset {}

  it('instantiates the pool "users" with self sign-up and Google sign-in', () => {
    const preset = readPresetModule({ Auth }, FILE);
    expect(preset.name).toBe('auth');
    expect(preset.stores).toEqual([]);
    expect(preset.userPools).toHaveLength(1);

    const pool = poolReader.fromClass(preset.userPools[0]);
    expect(pool.name).toBe('users');
    expect(preset.userPools[0].name).toBe('UsersUserPool');
    expect(pool.selfSignUp).toBe(true);
    expect(pool.identityProviders).toEqual([
      { kind: 'google', clientIdVariable: 'GOOGLE_CLIENT_ID', clientSecretSecret: 'GOOGLE_CLIENT_SECRET' },
    ]);
    expect(pool.oauthCallbackPath).toBe('/auth/callback');
    expect(pool.mfa).toBe('off');
    expect(pool.default).toBe(false);
  });

  it('builds the pool once per subclass, so every read sees one class', () => {
    expect(Auth.userPool()).toBe(Auth.userPool());
    expect(Auth.userPools[0]).toBe(Auth.userPool());
    class OtherAuth extends WaldeAuthPreset {}
    expect(OtherAuth.userPool()).not.toBe(Auth.userPool());
  });

  it('contributes the API "me", deployed as "auth-me", guarded by the pool and granted read on it', () => {
    const preset = readPresetModule({ Auth }, FILE);
    expect(preset.apis.map((api) => api.name)).toEqual(['auth-me']);
    expect(Auth.apis.me).toBe(WaldeAuthMeApi.for(Auth.userPool()));

    const api = new Auth.apis.me();
    expect(api.auth).toMatchObject({ kind: 'pool', pool: Auth.userPool() });
    expect(api.permissions).toHaveLength(1);
    expect(api.permissions[0].resource).toBe(Auth.userPool());
  });
});

describe('WaldeAuthPreset, overrides form', () => {
  class Members extends WaldeAuthPreset {
    static readonly poolName = 'members';
    static readonly groups = { admin: WaldeUserGroup.group() };
    static readonly mfa = 'optional' as const;
    static readonly default = true;
    static readonly identityProviders = [
      WaldeIdentityProvider.google({ clientIdVariable: 'MEMBERS_GOOGLE_ID', clientSecretSecret: 'MEMBERS_GOOGLE_SECRET' }),
    ];
  }

  it('overlays the subclass settings on the preset defaults', () => {
    const preset = readPresetModule({ Members }, '/project/dev/cloud/src/presets/members-auth.ts');
    const pool = poolReader.fromClass(preset.userPools[0]);
    expect(pool.name).toBe('members');
    expect(pool.selfSignUp).toBe(true);
    expect(pool.groups.map((group) => group.name)).toEqual(['admin']);
    expect(pool.mfa).toBe('optional');
    expect(pool.default).toBe(true);
    expect(pool.identityProviders[0].clientIdVariable).toBe('MEMBERS_GOOGLE_ID');
    expect(preset.apis.map((api) => api.name)).toEqual(['members-auth-me']);
  });

  it('refuses a poolName that cannot name a pool', () => {
    class Broken extends WaldeAuthPreset {
      static readonly poolName = 'Members';
    }
    expect(() => readPresetModule({ Broken }, FILE)).toThrow(/poolName "Members" is not a pool name/);
  });
});

describe('WaldeAuthPreset, pool form', () => {
  class CustomersUserPool extends WaldeUserPool {
    static readonly selfSignUp = true;
  }

  it('hands the declared pool over as it is', () => {
    class Auth extends WaldeAuthPreset {
      static readonly pool = CustomersUserPool;
    }
    const preset = readPresetModule({ Auth }, FILE);
    expect(preset.userPools).toEqual([CustomersUserPool]);
    expect(Auth.userPool()).toBe(CustomersUserPool);
    expect(new Auth.apis.me().auth).toMatchObject({ pool: CustomersUserPool });
  });

  it('refuses pool beside any other override, naming every one', () => {
    class Auth extends WaldeAuthPreset {
      static readonly pool = CustomersUserPool;
      static readonly mfa = 'required' as const;
    }
    expect(() => readPresetModule({ Auth }, FILE)).toThrow(
      'The preset "auth" sets "pool" and "mfa"; configure the pool in CustomersUserPool instead.',
    );

    class Both extends WaldeAuthPreset {
      static readonly pool = CustomersUserPool;
      static readonly poolName = 'members';
      static readonly selfSignUp = false;
    }
    expect(() => readPresetModule({ Both }, FILE)).toThrow(
      'The preset "auth" sets "pool" and "poolName", "selfSignUp"; configure the pool in CustomersUserPool instead.',
    );
  });

  it('refuses a pool that is not a pool class', () => {
    class Auth extends WaldeAuthPreset {
      static readonly pool = class NotAPool {} as never;
    }
    expect(() => readPresetModule({ Auth }, FILE)).toThrow(/not a class extending WaldeUserPool/);
  });
});

describe('WaldeAuthPreset, unknown override', () => {
  it('refuses a static member it does not accept', () => {
    class Auth extends WaldeAuthPreset {
      static readonly selfSignup = true;
    }
    expect(() => readPresetModule({ Auth }, FILE)).toThrow(
      /The preset "auth" declares "selfSignup", which WaldeAuthPreset does not accept/,
    );
  });
});

describe('WaldeAuthMeApi', () => {
  class Auth extends WaldeAuthPreset {}

  it('answers the signed-in user from the pool', async () => {
    const api = new Auth.apis.me();
    const calls: unknown[] = [];
    Object.assign(api, {
      user: () => ({ id: 'u-1' }),
      cloud: () => ({
        userPool: (pool: unknown) => ({
          user: (identity: unknown) => {
            calls.push([pool, identity]);
            return {
              get: () => ({
                resolve: async () =>
                  ok(
                    some({
                      id: 'u-1',
                      email: 'Ada@Example.com',
                      emailVerified: true,
                      name: none(),
                      groups: ['writers', 'admin'],
                      createdAt: '2026-12-17T10:00:00.000Z',
                      linkedProviders: ['google'],
                    }),
                  ),
              }),
            };
          },
        }),
      }),
    });
    await expect(api.handler()).resolves.toEqual({
      id: 'u-1',
      email: 'Ada@Example.com',
      emailVerified: true,
      name: '',
      groups: ['admin', 'writers'],
      linkedProviders: ['google'],
      createdAt: '2026-12-17T10:00:00.000Z',
    });
    expect(calls).toEqual([[Auth.userPool(), { id: 'u-1' }]]);
  });
});
