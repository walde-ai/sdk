import { describe, expect, it } from 'vitest';

import { WaldeUserAttribute } from '../../user-attribute';
import { WaldeUserGroup } from '../../user-group';
import { WaldeUserPool } from '../../user-pool';
import { UserPoolDefinitionReader } from '../../user-pool-definition-reader';
import { IdTokenUserMapper, WaldeUser } from '../walde-user';

class UsersUserPool extends WaldeUserPool {
  static readonly groups = {
    admin: WaldeUserGroup.group(),
    editor: WaldeUserGroup.group(),
  };
  static readonly attributes = {
    companyName: WaldeUserAttribute.string(),
    plan: WaldeUserAttribute.string().optional(),
    seats: WaldeUserAttribute.number(),
    ratio: WaldeUserAttribute.number().optional(),
    active: WaldeUserAttribute.boolean(),
    beta: WaldeUserAttribute.boolean().optional(),
  };
}

class StaffUserPool extends WaldeUserPool {
  static readonly groups = {
    support: WaldeUserGroup.group(),
  };
}

describe('WaldeUser.email', () => {
  it('names a Walde user by address, as written', () => {
    expect(WaldeUser.email('Anna@pizzeria.example')).toEqual({ kind: 'email', email: 'Anna@pizzeria.example' });
  });

  it('answers data that nobody can change', () => {
    expect(Object.isFrozen(WaldeUser.email('anna@pizzeria.example'))).toBe(true);
    expect(Object.isFrozen(WaldeUser.fromInput('ownerEmail'))).toBe(true);
    expect(WaldeUser.fromInput('ownerEmail')).toEqual({ kind: 'input', field: 'ownerEmail' });
    expect(Object.isFrozen(WaldeUser)).toBe(true);
  });
});

describe('IdTokenUserMapper (WaldeUser claims mapping)', () => {
  const mapper = new IdTokenUserMapper();
  const reader = new UserPoolDefinitionReader();
  const usersDef = reader.fromClass(UsersUserPool);

  function baseClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      sub: 'user-sub-1',
      email: 'Ada@Example.com',
      email_verified: true,
      'cognito:username': 'ada@example.com',
      name: 'Ada Lovelace',
      'cognito:groups': ['admin', 'editor'],
      'custom:companyName': 'Acme',
      'custom:seats': '25',
      'custom:active': 'true',
      ...overrides,
    };
  }

  it('maps standard claims, custom attributes of every type, groups, inGroup, and isFrom into a frozen WaldeUser', () => {
    const user = mapper.fromClaimsForDefinition<typeof UsersUserPool>({
      claims: baseClaims({
        'custom:plan': 'pro',
        'custom:ratio': '3.5',
        'custom:beta': 'false',
      }),
      definition: usersDef,
    });

    expect(Object.isFrozen(user)).toBe(true);
    expect(Object.isFrozen(user.groups)).toBe(true);
    expect(Object.isFrozen(user.attributes)).toBe(true);

    expect(user.id).toBe('user-sub-1');
    expect(user.email).toBe('Ada@Example.com');
    expect(user.username).toBe('ada@example.com');
    expect(user.emailVerified).toBe(true);
    expect(user.name.isSome()).toBe(true);
    expect(user.name.isSome() && user.name.value).toBe('Ada Lovelace');
    expect(user.pool).toBe('users');
    expect(user.groups).toEqual(['admin', 'editor']);
    expect(user.inGroup('admin')).toBe(true);
    expect(user.inGroup('editor')).toBe(true);
    expect(user.isFrom(UsersUserPool)).toBe(true);
    expect(user.isFrom(StaffUserPool)).toBe(false);

    expect(user.attributes.companyName).toBe('Acme');
    expect(user.attributes.seats).toBe(25);
    expect(user.attributes.active).toBe(true);
    expect(user.attributes.plan.isSome() && user.attributes.plan.value).toBe('pro');
    expect(user.attributes.ratio.isSome() && user.attributes.ratio.value).toBe(3.5);
    expect(user.attributes.beta.isSome() && user.attributes.beta.value).toBe(false);
  });

  it('defaults absent cognito:groups to an empty frozen array and absent optional attributes and name to none()', () => {
    const claims = baseClaims();
    delete claims['cognito:groups'];
    delete claims['name'];

    const user = mapper.fromClaimsForDefinition<typeof UsersUserPool>({
      claims,
      definition: usersDef,
    });

    expect(user.groups).toEqual([]);
    expect(Object.isFrozen(user.groups)).toBe(true);
    expect(user.inGroup('admin')).toBe(false);
    expect(user.name.isNone()).toBe(true);
    expect(user.attributes.plan.isNone()).toBe(true);
    expect(user.attributes.ratio.isNone()).toBe(true);
    expect(user.attributes.beta.isNone()).toBe(true);
  });

  it('throws the exact 500 message when a required custom attribute is absent', () => {
    const claims = baseClaims();
    delete claims['custom:companyName'];

    expect(() =>
      mapper.fromClaimsForDefinition({ claims, definition: usersDef }),
    ).toThrow(
      "The user user-sub-1 of the user pool 'users' has no valid value for the attribute 'companyName'.",
    );
  });

  it('throws the exact 500 message when a number attribute is not a finite number', () => {
    expect(() =>
      mapper.fromClaimsForDefinition({
        claims: baseClaims({ 'custom:seats': 'not-a-number' }),
        definition: usersDef,
      }),
    ).toThrow(
      "The user user-sub-1 of the user pool 'users' has no valid value for the attribute 'seats'.",
    );

    expect(() =>
      mapper.fromClaimsForDefinition({
        claims: baseClaims({ 'custom:seats': 'Infinity' }),
        definition: usersDef,
      }),
    ).toThrow(
      "The user user-sub-1 of the user pool 'users' has no valid value for the attribute 'seats'.",
    );
  });

  it('throws the exact 500 message when a boolean attribute is not true or false', () => {
    expect(() =>
      mapper.fromClaimsForDefinition({
        claims: baseClaims({ 'custom:active': 'yes' }),
        definition: usersDef,
      }),
    ).toThrow(
      "The user user-sub-1 of the user pool 'users' has no valid value for the attribute 'active'.",
    );
  });

  it('throws the exact 500 message when email or cognito:username claim is absent', () => {
    const noEmail = baseClaims();
    delete noEmail['email'];
    expect(() =>
      mapper.fromClaimsForDefinition({ claims: noEmail, definition: usersDef }),
    ).toThrow(
      "The user user-sub-1 of the user pool 'users' has no valid value for the attribute 'email'.",
    );

    const noUsername = baseClaims();
    delete noUsername['cognito:username'];
    expect(() =>
      mapper.fromClaimsForDefinition({ claims: noUsername, definition: usersDef }),
    ).toThrow(
      "The user user-sub-1 of the user pool 'users' has no valid value for the attribute 'cognito:username'.",
    );
  });
});
