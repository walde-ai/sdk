import { describe, expect, it } from 'vitest';

import { WaldeUserAttribute } from '../user-attribute';
import { WaldeUserGroup } from '../user-group';
import { WaldeUserPool, userPoolUsername } from '../user-pool';

describe('WaldeUserPool authoring entities', () => {
  it('provides safe frozen defaults on the base class', () => {
    expect(WaldeUserPool.SELF_SIGN_UP_ENABLED).toBe(true);
    expect(WaldeUserPool.SELF_SIGN_UP_DISABLED).toBe(false);
    expect(WaldeUserPool.MFA_OFF).toBe('off');
    expect(WaldeUserPool.MFA_OPTIONAL).toBe('optional');
    expect(WaldeUserPool.MFA_REQUIRED).toBe('required');
    expect(WaldeUserPool.TERMINATION_PROTECTION_ENABLED).toBe(true);
    expect(WaldeUserPool.TERMINATION_PROTECTION_DISABLED).toBe(false);

    expect(WaldeUserPool.selfSignUp).toBe(false);
    expect(WaldeUserPool.groups).toEqual({});
    expect(Object.isFrozen(WaldeUserPool.groups)).toBe(true);
    expect(WaldeUserPool.attributes).toEqual({});
    expect(Object.isFrozen(WaldeUserPool.attributes)).toBe(true);
    expect(WaldeUserPool.passwordPolicy).toEqual({
      minimumLength: 8,
      requireUppercase: true,
      requireLowercase: true,
      requireNumbers: true,
      requireSymbols: false,
    });
    expect(Object.isFrozen(WaldeUserPool.passwordPolicy)).toBe(true);
    expect(WaldeUserPool.mfa).toBe('off');
    expect(WaldeUserPool.default).toBe(false);
    expect(WaldeUserPool.terminationProtection).toBe(true);
  });

  it('builds frozen group descriptors protected by default with unprotected() returning a frozen unprotected descriptor', () => {
    const protectedGroup = WaldeUserGroup.group();
    expect(protectedGroup.terminationProtection).toBe(true);
    expect(Object.isFrozen(protectedGroup)).toBe(true);

    const unprotectedGroup = protectedGroup.unprotected();
    expect(unprotectedGroup.terminationProtection).toBe(false);
    expect(Object.isFrozen(unprotectedGroup)).toBe(true);
    // Calling unprotected() does not mutate the original descriptor.
    expect(protectedGroup.terminationProtection).toBe(true);
    expect(unprotectedGroup.unprotected().terminationProtection).toBe(false);
  });

  it('builds frozen attribute descriptors required by default with optional() returning a frozen optional descriptor', () => {
    const str = WaldeUserAttribute.string();
    const num = WaldeUserAttribute.number();
    const bool = WaldeUserAttribute.boolean();

    expect(str.type).toBe('string');
    expect(str.required).toBe(true);
    expect(Object.isFrozen(str)).toBe(true);
    expect(str.optional().type).toBe('string');
    expect(str.optional().required).toBe(false);
    expect(Object.isFrozen(str.optional())).toBe(true);
    expect(str.required).toBe(true);

    expect(num.type).toBe('number');
    expect(num.required).toBe(true);
    expect(num.optional().type).toBe('number');
    expect(num.optional().required).toBe(false);

    expect(bool.type).toBe('boolean');
    expect(bool.required).toBe(true);
    expect(bool.optional().type).toBe('boolean');
    expect(bool.optional().required).toBe(false);
  });

  it('userPoolUsername lowercases with JavaScript locale-independent lowercase without trimming', () => {
    expect(userPoolUsername('Ada.Lovelace@Example.COM')).toBe('ada.lovelace@example.com');
    expect(userPoolUsername('  Ada@Example.com  ')).toBe('  ada@example.com  ');
    expect(userPoolUsername('already@lower.io')).toBe('already@lower.io');
  });
});
