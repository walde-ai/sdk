import { describe, expect, it } from 'vitest';

import { WaldeGrantSet } from '../grant/walde-grant-set';
import { WaldeStore } from '../store';
import { WaldeUserPool } from '../user-pool';
import {
  USER_POOL_CAPABILITIES,
  USER_POOL_CAPABILITY_IAM_ACTIONS,
  USER_POOL_GRANT_KIND_NAME,
  USER_POOL_OPERATIONS_TABLE,
  WaldeUserPoolGrant,
  formatUserPoolCapabilityChain,
} from '../user-pool-grant';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

class UsersUserPool extends WaldeUserPool {}
class StaffUserPool extends WaldeUserPool {}
class LeadsStore extends WaldeStore {}

describe('WaldeUserPoolGrant', () => {
  it('accumulates all nine capabilities in canonical order, deduplicates repeats, and freezes every instance', () => {
    const empty = UsersUserPool.grant();
    expect(empty).toBeInstanceOf(WaldeUserPoolGrant);
    expect(empty.kind).toBe(USER_POOL_GRANT_KIND_NAME);
    expect(empty.resource).toBe(UsersUserPool);
    expect(empty.poolName).toBe('users');
    expect(empty.capabilities).toEqual([]);
    expect(Object.isFrozen(empty)).toBe(true);
    expect(Object.isFrozen(empty.capabilities)).toBe(true);

    const chained = empty
      .linkAccounts()
      .delete()
      .invite()
      .manageGroups()
      .read()
      .updateProfile()
      .suspend()
      .revokeSessions()
      .resetPassword()
      .invite()
      .delete();

    expect(chained.capabilities).toEqual(USER_POOL_CAPABILITIES);
    expect(Object.isFrozen(chained)).toBe(true);
    expect(empty.capabilities).toEqual([]);
  });

  it('merges repeated user-pool grants in WaldeGrantSet alongside store grants', () => {
    const grants = WaldeGrantSet.fromPermissions(
      [
        UsersUserPool.grant().manageGroups(),
        LeadsStore.grant().read(),
        UsersUserPool.grant().invite().read(),
        StaffUserPool.grant().delete(),
      ],
      'MixedApi',
    );

    expect(grants.covers(UsersUserPool, 'read')).toBe(true);
    expect(grants.covers(UsersUserPool, 'invite')).toBe(true);
    expect(grants.covers(UsersUserPool, 'manage-groups')).toBe(true);
    expect(grants.covers(UsersUserPool, 'delete')).toBe(false);
    expect(grants.covers(StaffUserPool, 'delete')).toBe(true);
    expect(grants.covers(StaffUserPool, 'read')).toBe(false);
    expect(grants.covers(LeadsStore, 'read')).toBe(true);

    expect(grants.capabilitiesOf(UsersUserPool)).toEqual(['read', 'invite', 'manage-groups']);
    expect(grants.entries()).toEqual([
      { kind: 'store', name: 'leads', capabilities: ['read'] },
      { kind: 'user-pool', name: 'staff', capabilities: ['delete'] },
      { kind: 'user-pool', name: 'users', capabilities: ['read', 'invite', 'manage-groups'] },
    ]);
  });

  it('refuses an empty user-pool grant in WaldeGrantSet with fluent method hints', () => {
    const attempt = (): WaldeGrantSet =>
      WaldeGrantSet.fromPermissions([UsersUserPool.grant()], 'EmptyPoolApi');
    expect(attempt).toThrow(WaldeConfigurationError);
    expect(attempt).toThrow(/UsersUserPool\.grant\(\) lists no capability/);
    expect(attempt).toThrow(/\.updateProfile\(\)/);
    expect(attempt).toThrow(/\.manageGroups\(\)/);
  });

  it('puts link-accounts last and gives it no IAM action, because the platform links and not the task', () => {
    expect(UsersUserPool.grant().linkAccounts().capabilities).toEqual(['link-accounts']);
    expect(USER_POOL_CAPABILITIES.at(-1)).toBe('link-accounts');
    expect(USER_POOL_CAPABILITY_IAM_ACTIONS['link-accounts']).toEqual([]);
    expect(formatUserPoolCapabilityChain(['link-accounts', 'read'])).toBe('read().linkAccounts()');
  });

  it('pins the thirteen IAM actions across the nine capabilities with no forbidden actions', () => {
    const allActions = Object.values(USER_POOL_CAPABILITY_IAM_ACTIONS).flat();
    expect(allActions).toHaveLength(13);
    expect(new Set(allActions).size).toBe(13);
    expect(allActions).not.toContain('cognito-idp:AdminSetUserPassword');
    expect(allActions).not.toContain('cognito-idp:AdminDeleteUserAttributes');
    expect(allActions).not.toContain('cognito-idp:AdminInitiateAuth');

    for (const spec of Object.values(USER_POOL_OPERATIONS_TABLE)) {
      const allowedByCaps = new Set(
        spec.requiredCapabilities.flatMap((cap) => USER_POOL_CAPABILITY_IAM_ACTIONS[cap]),
      );
      for (const action of spec.cognitoActions) {
        expect(allowedByCaps.has(action)).toBe(true);
      }
    }

    expect(formatUserPoolCapabilityChain(['manage-groups', 'invite'])).toBe(
      'invite().manageGroups()',
    );
  });
});
