import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { DEFAULT_OAUTH_CALLBACK_PATH, WaldeIdentityProvider } from '../identity-provider';
import { WaldeUserAttribute } from '../user-attribute';
import { WaldeUserGroup } from '../user-group';
import { WaldeUserPool } from '../user-pool';
import {
  UserPoolDefinitionReader,
  resolveDefaultUserPool,
} from '../user-pool-definition-reader';

describe('UserPoolDefinitionReader', () => {
  const reader = new UserPoolDefinitionReader();

  it('reads an empty subclass with all defaults and derives the name from the file or class', () => {
    class SupportAgentsUserPool extends WaldeUserPool {}

    const fromModule = reader.fromModule(
      { SupportAgentsUserPool, HELPER: 42 },
      'dev/cloud/src/user-pools/support-agents.ts',
    );
    expect(fromModule.name).toBe('support-agents');
    expect(fromModule.poolClass).toBe(SupportAgentsUserPool);
    expect(fromModule.selfSignUp).toBe(false);
    expect(fromModule.groups).toEqual([]);
    expect(fromModule.attributes).toEqual([]);
    expect(fromModule.passwordPolicy).toEqual({
      minimumLength: 8,
      requireUppercase: true,
      requireLowercase: true,
      requireNumbers: true,
      requireSymbols: false,
    });
    expect(fromModule.mfa).toBe('off');
    expect(fromModule.default).toBe(false);
    expect(fromModule.terminationProtection).toBe(true);

    const fromClass = reader.fromClass(SupportAgentsUserPool);
    expect(fromClass.name).toBe('support-agents');
    expect(fromClass.poolClass).toBe(SupportAgentsUserPool);
  });

  it('reads custom settings, sorts groups and attributes, and attaches custom: cognitoName', () => {
    class UsersUserPool extends WaldeUserPool {
      static readonly selfSignUp = WaldeUserPool.SELF_SIGN_UP_DISABLED;
      static readonly groups = {
        editor: WaldeUserGroup.group(),
        admin: WaldeUserGroup.group(),
        legacy: WaldeUserGroup.group().unprotected(),
      };
      static readonly attributes = {
        seats: WaldeUserAttribute.number().optional(),
        companyName: WaldeUserAttribute.string(),
        isVip: WaldeUserAttribute.boolean().optional(),
      };
      static readonly passwordPolicy = {
        minimumLength: 12,
        requireUppercase: true,
        requireLowercase: true,
        requireNumbers: true,
        requireSymbols: true,
      };
      static readonly mfa = WaldeUserPool.MFA_OPTIONAL;
      static readonly default = true;
      static readonly terminationProtection = WaldeUserPool.TERMINATION_PROTECTION_DISABLED;
    }

    const def = reader.fromModule({ UsersUserPool }, 'dev/cloud/src/user-pools/users.ts');
    expect(def.groups).toEqual([
      { name: 'admin', terminationProtection: true },
      { name: 'editor', terminationProtection: true },
      { name: 'legacy', terminationProtection: false },
    ]);
    expect(def.attributes).toEqual([
      { name: 'companyName', cognitoName: 'custom:companyName', type: 'string', required: true },
      { name: 'isVip', cognitoName: 'custom:isVip', type: 'boolean', required: false },
      { name: 'seats', cognitoName: 'custom:seats', type: 'number', required: false },
    ]);
    expect(def.passwordPolicy.minimumLength).toBe(12);
    expect(def.passwordPolicy.requireSymbols).toBe(true);
    expect(def.mfa).toBe('optional');
    expect(def.default).toBe(true);
    expect(def.terminationProtection).toBe(false);
  });

  it('refuses invalid file names, default export, missing class, multiple classes, and wrong class name', () => {
    class UsersUserPool extends WaldeUserPool {}
    class OtherUserPool extends WaldeUserPool {}

    expect(() =>
      reader.fromModule({ UsersUserPool }, 'dev/cloud/src/user-pools/-bad.ts'),
    ).toThrow(WaldeConfigurationError);

    expect(() =>
      reader.fromModule({ default: UsersUserPool }, 'dev/cloud/src/user-pools/users.ts'),
    ).toThrow(/default export/i);

    expect(() =>
      reader.fromModule({ foo: 'bar' }, 'dev/cloud/src/user-pools/users.ts'),
    ).toThrow(/rule 1/i);

    expect(() =>
      reader.fromModule(
        { UsersUserPool, OtherUserPool },
        'dev/cloud/src/user-pools/users.ts',
      ),
    ).toThrow(/rule 1/i);

    expect(() =>
      reader.fromModule({ OtherUserPool }, 'dev/cloud/src/user-pools/users.ts'),
    ).toThrow(/UsersUserPool/);
  });

  it('enforces rules 3..7 on booleans, groups, attributes, passwordPolicy, and mfa', () => {
    class BadBoolUserPool extends WaldeUserPool {
      static readonly selfSignUp = 'yes' as unknown as boolean;
    }
    expect(() =>
      reader.fromModule({ BadBoolUserPool }, 'dev/cloud/src/user-pools/bad-bool.ts'),
    ).toThrow(/rule 3/i);

    class BadGroupNameUserPool extends WaldeUserPool {
      static readonly groups = { Admin: WaldeUserGroup.group() };
    }
    expect(() =>
      reader.fromModule({ BadGroupNameUserPool }, 'dev/cloud/src/user-pools/bad-group-name.ts'),
    ).toThrow(/rule 4/i);

    class FakeGroupUserPool extends WaldeUserPool {
      static readonly groups = {
        admin: { terminationProtection: true } as unknown as ReturnType<typeof WaldeUserGroup.group>,
      };
    }
    expect(() =>
      reader.fromModule({ FakeGroupUserPool }, 'dev/cloud/src/user-pools/fake-group.ts'),
    ).toThrow(/rule 4/i);

    const tooManyGroups: Record<string, ReturnType<typeof WaldeUserGroup.group>> = {};
    for (let i = 0; i < 101; i += 1) {
      tooManyGroups[`g${i}`] = WaldeUserGroup.group();
    }
    class TooManyGroupsUserPool extends WaldeUserPool {
      static readonly groups = tooManyGroups;
    }
    expect(() =>
      reader.fromModule({ TooManyGroupsUserPool }, 'dev/cloud/src/user-pools/too-many-groups.ts'),
    ).toThrow(/rule 4/i);

    class BadAttrNameUserPool extends WaldeUserPool {
      static readonly attributes = { 'bad-name': WaldeUserAttribute.string() };
    }
    expect(() =>
      reader.fromModule({ BadAttrNameUserPool }, 'dev/cloud/src/user-pools/bad-attr-name.ts'),
    ).toThrow(/rule 5/i);

    class FakeAttrUserPool extends WaldeUserPool {
      static readonly attributes = {
        plan: { type: 'string', required: false } as unknown as ReturnType<typeof WaldeUserAttribute.string>,
      };
    }
    expect(() =>
      reader.fromModule({ FakeAttrUserPool }, 'dev/cloud/src/user-pools/fake-attr.ts'),
    ).toThrow(/rule 5/i);

    const tooManyAttrs: Record<string, ReturnType<typeof WaldeUserAttribute.string>> = {};
    for (let i = 0; i < 51; i += 1) {
      tooManyAttrs[`a${i}`] = WaldeUserAttribute.string();
    }
    class TooManyAttrsUserPool extends WaldeUserPool {
      static readonly attributes = tooManyAttrs;
    }
    expect(() =>
      reader.fromModule({ TooManyAttrsUserPool }, 'dev/cloud/src/user-pools/too-many-attrs.ts'),
    ).toThrow(/rule 5/i);

    class ShortPasswordUserPool extends WaldeUserPool {
      static readonly passwordPolicy = {
        minimumLength: 7,
        requireUppercase: true,
        requireLowercase: true,
        requireNumbers: true,
        requireSymbols: false,
      };
    }
    expect(() =>
      reader.fromModule({ ShortPasswordUserPool }, 'dev/cloud/src/user-pools/short-password.ts'),
    ).toThrow(/rule 6/i);

    class ExtraPolicyFieldUserPool extends WaldeUserPool {
      static readonly passwordPolicy = {
        minimumLength: 8,
        requireUppercase: true,
        requireLowercase: true,
        requireNumbers: true,
        requireSymbols: false,
        extra: true,
      } as unknown as typeof WaldeUserPool.passwordPolicy;
    }
    expect(() =>
      reader.fromModule({ ExtraPolicyFieldUserPool }, 'dev/cloud/src/user-pools/extra-policy-field.ts'),
    ).toThrow(/rule 6/i);

    class BadMfaUserPool extends WaldeUserPool {
      static readonly mfa = 'sms' as unknown as typeof WaldeUserPool.mfa;
    }
    expect(() =>
      reader.fromModule({ BadMfaUserPool }, 'dev/cloud/src/user-pools/bad-mfa.ts'),
    ).toThrow(/rule 7/i);
  });

  it('enforces rule 8 (selfSignUp with required attribute) naming the first required attribute alphabetically', () => {
    class PublicUsersUserPool extends WaldeUserPool {
      static readonly selfSignUp = WaldeUserPool.SELF_SIGN_UP_ENABLED;
      static readonly attributes = {
        zeta: WaldeUserAttribute.string(),
        alpha: WaldeUserAttribute.string(),
        optionalOne: WaldeUserAttribute.string().optional(),
      };
    }

    expect(() =>
      reader.fromModule(
        { PublicUsersUserPool },
        'dev/cloud/src/user-pools/public-users.ts',
      ),
    ).toThrow(
      "dev/cloud/src/user-pools/public-users.ts: a pool with self sign-up enabled cannot declare the required attribute 'alpha', because users who sign up cannot set custom attributes. Declare it with .optional(), or disable self sign-up.",
    );
  });

  it('allows selfSignUp when all custom attributes are optional', () => {
    class PublicUsersUserPool extends WaldeUserPool {
      static readonly selfSignUp = WaldeUserPool.SELF_SIGN_UP_ENABLED;
      static readonly attributes = {
        companyName: WaldeUserAttribute.string().optional(),
      };
    }

    const def = reader.fromModule(
      { PublicUsersUserPool },
      'dev/cloud/src/user-pools/public-users.ts',
    );
    expect(def.selfSignUp).toBe(true);
    expect(def.attributes).toHaveLength(1);
  });
});

describe('resolveDefaultUserPool', () => {
  it('returns null for empty list and the sole pool name for a single pool regardless of default flag', () => {
    expect(resolveDefaultUserPool([])).toBeNull();
    expect(resolveDefaultUserPool([{ name: 'users', declaredDefault: false }])).toBe('users');
    expect(resolveDefaultUserPool([{ name: 'users', declaredDefault: true }])).toBe('users');
  });

  it('resolves the sole marked default among multiple pools and refuses zero or multiple defaults', () => {
    expect(
      resolveDefaultUserPool([
        { name: 'customers', declaredDefault: true, filePath: 'dev/cloud/src/user-pools/customers.ts' },
        { name: 'staff', declaredDefault: false, filePath: 'dev/cloud/src/user-pools/staff.ts' },
      ]),
    ).toBe('customers');

    expect(() =>
      resolveDefaultUserPool([
        { name: 'customers', declaredDefault: false, filePath: 'dev/cloud/src/user-pools/customers.ts' },
        { name: 'staff', declaredDefault: false, filePath: 'dev/cloud/src/user-pools/staff.ts' },
      ]),
    ).toThrow(/customers\.ts.*staff\.ts/);

    expect(() =>
      resolveDefaultUserPool([
        { name: 'customers', declaredDefault: true, filePath: 'dev/cloud/src/user-pools/customers.ts' },
        { name: 'staff', declaredDefault: true, filePath: 'dev/cloud/src/user-pools/staff.ts' },
        { name: 'partners', declaredDefault: false, filePath: 'dev/cloud/src/user-pools/partners.ts' },
      ]),
    ).toThrow(/customers\.ts.*staff\.ts/);
  });

  it('refuses more than 10 user pools naming count and limit', () => {
    const eleven = Array.from({ length: 11 }, (_, idx) => ({
      name: `pool-${idx}`,
      declaredDefault: idx === 0,
    }));

    expect(() => resolveDefaultUserPool(eleven)).toThrow(/11.*10/);
  });
});

describe('UserPoolDefinitionReader identity provider rules', () => {
  const reader = new UserPoolDefinitionReader();
  const google = (): ReturnType<typeof WaldeIdentityProvider.google> =>
    WaldeIdentityProvider.google({ clientIdVariable: 'GOOGLE_CLIENT_ID', clientSecretSecret: 'GOOGLE_CLIENT_SECRET' });

  it('reads no provider and the default callback path from a pool that declares neither', () => {
    class UsersUserPool extends WaldeUserPool {}
    const definition = reader.fromClass(UsersUserPool);
    expect(definition.identityProviders).toEqual([]);
    expect(definition.oauthCallbackPath).toBe(DEFAULT_OAUTH_CALLBACK_PATH);
  });

  it('reads a Google provider and a declared callback path', () => {
    class MembersUserPool extends WaldeUserPool {
      static readonly selfSignUp = true;
      static readonly identityProviders = [google()];
      static readonly oauthCallbackPath = '/members/callback';
    }
    const definition = reader.fromModule({ MembersUserPool }, 'dev/cloud/src/user-pools/members.ts');
    expect(definition.identityProviders).toEqual([
      { kind: 'google', clientIdVariable: 'GOOGLE_CLIENT_ID', clientSecretSecret: 'GOOGLE_CLIENT_SECRET' },
    ]);
    expect(definition.oauthCallbackPath).toBe('/members/callback');
  });

  it('refuses identityProviders that are not built with WaldeIdentityProvider (rule 9)', () => {
    class UsersUserPool extends WaldeUserPool {
      static readonly selfSignUp = true;
      static readonly identityProviders = [
        { kind: 'google', clientIdVariable: 'GOOGLE_CLIENT_ID', clientSecretSecret: 'GOOGLE_CLIENT_SECRET' },
      ] as never;
    }
    expect(() => reader.fromModule({ UsersUserPool }, 'dev/cloud/src/user-pools/users.ts')).toThrow(/rule 9/);
  });

  it('refuses two providers of one kind, a reserved name, and equal names (rule 9)', () => {
    class TwiceUserPool extends WaldeUserPool {
      static readonly selfSignUp = true;
      static readonly identityProviders = [google(), google()];
    }
    expect(() => reader.fromClass(TwiceUserPool)).toThrow(/rule 9/);

    class ReservedUserPool extends WaldeUserPool {
      static readonly selfSignUp = true;
      static readonly identityProviders = [
        WaldeIdentityProvider.google({ clientIdVariable: 'WALDE_GOOGLE_ID', clientSecretSecret: 'GOOGLE_CLIENT_SECRET' }),
      ];
    }
    expect(() => reader.fromClass(ReservedUserPool)).toThrow(/rule 9/);

    class SameUserPool extends WaldeUserPool {
      static readonly selfSignUp = true;
      static readonly identityProviders = [
        WaldeIdentityProvider.google({ clientIdVariable: 'GOOGLE_ID', clientSecretSecret: 'GOOGLE_ID' }),
      ];
    }
    expect(() => reader.fromClass(SameUserPool)).toThrow(/rule 9/);
  });

  it.each(['auth/callback', '/auth?x=1', '/auth#top', '/_walde/callback'])(
    'refuses the oauthCallbackPath %s (rule 10)',
    (callbackPath) => {
      class UsersUserPool extends WaldeUserPool {
        static readonly oauthCallbackPath = callbackPath;
      }
      expect(() => reader.fromClass(UsersUserPool)).toThrow(/rule 10/);
    },
  );

  it('refuses a provider on a pool without selfSignUp (rule 11)', () => {
    class UsersUserPool extends WaldeUserPool {
      static readonly identityProviders = [google()];
    }
    expect(() => reader.fromModule({ UsersUserPool }, 'dev/cloud/src/user-pools/users.ts')).toThrow(
      WaldeConfigurationError,
    );
    expect(() => reader.fromModule({ UsersUserPool }, 'dev/cloud/src/user-pools/users.ts')).toThrow(/rule 11/);
  });
});
