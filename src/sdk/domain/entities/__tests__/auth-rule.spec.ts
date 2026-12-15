import { describe, expect, it } from 'vitest';

import { WaldeApi } from '../api';
import {
  DEFAULT_API_AUTH_RULE,
  WALDE_AUTH_DEFAULT_POOL,
  WaldeAuth,
  isDefaultAuthRule,
  isWaldeAuthRule,
} from '../auth-rule';
import { WaldeUserGroup } from '../user-group';
import { WaldeUserPool } from '../user-pool';
import { WaldeForbiddenError, WaldeUserError } from '@/sdk/domain/errors';

class UsersUserPool extends WaldeUserPool {
  static readonly groups = {
    admin: WaldeUserGroup.group(),
    editor: WaldeUserGroup.group(),
  };
}

class StaffUserPool extends WaldeUserPool {
  static readonly groups = {
    support: WaldeUserGroup.group(),
  };
}

class DefaultAuthApi extends WaldeApi<undefined, void> {
  readonly inputSchema = {
    safeParse: (input: unknown): { success: true; data: undefined } => ({
      success: true,
      data: input as undefined,
    }),
  };

  async handler(): Promise<void> {
    return;
  }
}

describe('WaldeAuth builder and rule shapes', () => {
  it('builds a frozen public rule', () => {
    const rule = WaldeAuth.public();
    expect(Object.isFrozen(rule)).toBe(true);
    expect(rule.kind).toBe('public');
    expect(isWaldeAuthRule(rule)).toBe(true);
    expect(isDefaultAuthRule(rule)).toBe(false);
  });

  it('builds a frozen optional rule targeting the default pool', () => {
    const rule = WaldeAuth.optional();
    expect(Object.isFrozen(rule)).toBe(true);
    expect(rule.kind).toBe('optional');
    expect(rule.pool).toBe(WALDE_AUTH_DEFAULT_POOL);
    expect(isWaldeAuthRule(rule)).toBe(true);
  });

  it('builds frozen groups, allGroups, and users rules on the default pool', () => {
    const groupsRule = (WaldeAuth.groups as (...n: string[]) => ReturnType<typeof WaldeAuth.groups>)(
      'admin',
      'editor',
    );
    expect(Object.isFrozen(groupsRule)).toBe(true);
    expect(Object.isFrozen(groupsRule.groups)).toBe(true);
    expect(groupsRule.kind).toBe('groups');
    expect(groupsRule.pool).toBe(WALDE_AUTH_DEFAULT_POOL);
    expect(groupsRule.groups).toEqual(['admin', 'editor']);

    const allGroupsRule = (
      WaldeAuth.allGroups as (...n: string[]) => ReturnType<typeof WaldeAuth.allGroups>
    )('admin', 'editor');
    expect(Object.isFrozen(allGroupsRule)).toBe(true);
    expect(Object.isFrozen(allGroupsRule.groups)).toBe(true);
    expect(allGroupsRule.kind).toBe('all-groups');
    expect(allGroupsRule.groups).toEqual(['admin', 'editor']);

    const usersRule = WaldeAuth.users('alice@acme.com', 'bob@acme.com');
    expect(Object.isFrozen(usersRule)).toBe(true);
    expect(Object.isFrozen(usersRule.users)).toBe(true);
    expect(usersRule.kind).toBe('users');
    expect(usersRule.pool).toBe(WALDE_AUTH_DEFAULT_POOL);
    expect(usersRule.users).toEqual(['alice@acme.com', 'bob@acme.com']);
  });

  it('builds a frozen pool rule with optional, groups, allGroups, and users methods', () => {
    const poolRule = WaldeAuth.pool(StaffUserPool);
    expect(Object.isFrozen(poolRule)).toBe(true);
    expect(poolRule.kind).toBe('pool');
    expect(poolRule.pool).toBe(StaffUserPool);
    expect(isWaldeAuthRule(poolRule)).toBe(true);

    const optionalRule = poolRule.optional();
    expect(Object.isFrozen(optionalRule)).toBe(true);
    expect(optionalRule.kind).toBe('optional');
    expect(optionalRule.pool).toBe(StaffUserPool);

    const groupsRule = poolRule.groups('support');
    expect(Object.isFrozen(groupsRule)).toBe(true);
    expect(Object.isFrozen(groupsRule.groups)).toBe(true);
    expect(groupsRule.kind).toBe('groups');
    expect(groupsRule.pool).toBe(StaffUserPool);
    expect(groupsRule.groups).toEqual(['support']);

    const allGroupsRule = poolRule.allGroups('support');
    expect(Object.isFrozen(allGroupsRule)).toBe(true);
    expect(allGroupsRule.kind).toBe('all-groups');
    expect(allGroupsRule.pool).toBe(StaffUserPool);
    expect(allGroupsRule.groups).toEqual(['support']);

    const usersRule = poolRule.users('ops@acme.com');
    expect(Object.isFrozen(usersRule)).toBe(true);
    expect(usersRule.kind).toBe('users');
    expect(usersRule.pool).toBe(StaffUserPool);
    expect(usersRule.users).toEqual(['ops@acme.com']);
  });

  it('builds a frozen anyOf rule preserving branch order', () => {
    const first = WaldeAuth.pool(UsersUserPool);
    const second = WaldeAuth.pool(StaffUserPool).groups('support');
    const rule = WaldeAuth.anyOf(first, second);
    expect(Object.isFrozen(rule)).toBe(true);
    expect(Object.isFrozen(rule.branches)).toBe(true);
    expect(rule.kind).toBe('any-of');
    expect(rule.branches).toEqual([first, second]);
    expect(isWaldeAuthRule(rule)).toBe(true);
  });

  it('initializes WaldeApi.auth to the frozen default marker', () => {
    const api = new DefaultAuthApi();
    expect(api.auth).toBe(DEFAULT_API_AUTH_RULE);
    expect(Object.isFrozen(api.auth)).toBe(true);
    expect(isDefaultAuthRule(api.auth)).toBe(true);
    expect(isWaldeAuthRule(api.auth)).toBe(false);
  });

  it('rejects plain unbranded objects in isWaldeAuthRule', () => {
    expect(isWaldeAuthRule({ kind: 'public' })).toBe(false);
    expect(isWaldeAuthRule(null)).toBe(false);
    expect(isWaldeAuthRule('public')).toBe(false);
  });

  it('WaldeForbiddenError extends WaldeUserError and carries name WaldeForbiddenError', () => {
    const error = new WaldeForbiddenError('Only the owner may read it.', { ticketId: 't-1' });
    expect(error).toBeInstanceOf(WaldeForbiddenError);
    expect(error).toBeInstanceOf(WaldeUserError);
    expect(error.name).toBe('WaldeForbiddenError');
    expect(error.message).toBe('Only the owner may read it.');
    expect(error.details).toEqual({ ticketId: 't-1' });
  });
});
