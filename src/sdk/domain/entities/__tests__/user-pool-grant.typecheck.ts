/**
 * Compile-time pins for user-pool grants and `this.cloud().userPool(...)`
 * (spec issues/2026-12-12-walde-user-pools/05-user_administration.md).
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';

import { WaldeApi } from '../api';
import { WaldeStore } from '../store';
import { WaldeUserAttribute } from '../user-attribute';
import { WaldeUserGroup } from '../user-group';
import { WaldeUserPool } from '../user-pool';
import type { PoolUser, UserPoolPage } from '../pool-user';
import type { SiteUserAccount, SiteUserLinkCode } from '../site-user-account';
import type { WaldeUserPoolGrant } from '../user-pool-grant';
import type { WaldeCloud } from '../grant/walde-cloud-types';

type AssertEqual<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
function assertTrue<T extends true>(_value?: T): void {}

function acceptingSchema<T>(): { safeParse(input: unknown): { success: true; data: T } } {
  return { safeParse: (input): { success: true; data: T } => ({ success: true, data: input as T }) };
}

class LeadsStore extends WaldeStore {
  static readonly partitionKey = 'email';
}

class UsersUserPool extends WaldeUserPool {
  static readonly groups = {
    admin: WaldeUserGroup.group(),
    editor: WaldeUserGroup.group(),
    member: WaldeUserGroup.group(),
  };
  static readonly attributes = {
    companyName: WaldeUserAttribute.string().optional(),
    seats: WaldeUserAttribute.number().optional(),
    isVip: WaldeUserAttribute.boolean().optional(),
  };
}

class StaffUserPool extends WaldeUserPool {
  static readonly groups = {
    ops: WaldeUserGroup.group(),
    support: WaldeUserGroup.group(),
  };
  static readonly attributes = {
    department: WaldeUserAttribute.string(),
    badgeNumber: WaldeUserAttribute.number(),
    notes: WaldeUserAttribute.string().optional(),
  };
}

class BareUserPool extends WaldeUserPool {}

const UsersInvite = UsersUserPool.grant().invite();
const UsersRead = UsersUserPool.grant().read();

// Helper forms: named constant and explicit WaldeUserPoolGrant.
function inviteUserHelper(
  cloud: WaldeCloud<[typeof UsersInvite]>,
  email: string,
): Promise<Result<PoolUser<typeof UsersUserPool>, WaldeError>> {
  return cloud.userPool(UsersUserPool).user({ email }).create().resolve();
}

function readUserHelper(
  cloud: WaldeCloud<[WaldeUserPoolGrant<typeof UsersUserPool, 'read'>]>,
  email: string,
): Promise<Result<Option<PoolUser<typeof UsersUserPool>>, WaldeError>> {
  return cloud.userPool(UsersUserPool).user({ email }).get().resolve();
}

function readAndStoreHelper(
  cloud: WaldeCloud<[typeof UsersRead, ReturnType<typeof LeadsStore.grant>]>,
): void {
  void cloud.userPool(UsersUserPool).users().limit(10).resolve();
}

// 1. Full capabilities: every verb compiles with exact return types.
class FullAdminApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [
    UsersUserPool.grant()
      .read()
      .invite()
      .updateProfile()
      .manageGroups()
      .suspend()
      .revokeSessions()
      .resetPassword()
      .delete()
      .linkAccounts(),
    LeadsStore.grant().read(),
  ];

  async handler(): Promise<void> {
    const users = this.cloud().userPool(UsersUserPool);
    const bob = users.user({ email: 'bob@acme.com' });
    const byId = users.user({ id: 'sub-1' });

    const got: Promise<Result<Option<PoolUser<typeof UsersUserPool>>, WaldeError>> = bob.get().resolve();
    const gotById: Promise<Result<Option<PoolUser<typeof UsersUserPool>>, WaldeError>> = byId.get().resolve();
    const page: Promise<Result<UserPoolPage<typeof UsersUserPool>, WaldeError>> = users.users().limit(50).cursor('').resolve();
    const groupPage: Promise<Result<UserPoolPage<typeof UsersUserPool>, WaldeError>> = users.group('editor').users().limit(20).cursor('').resolve();
    const created: Promise<Result<PoolUser<typeof UsersUserPool>, WaldeError>> = bob
      .profile({ name: 'Bob', attributes: { companyName: 'Acme', seats: 4, isVip: true } })
      .groups('editor', 'member')
      .create()
      .resolve();
    const createdNoProfile: Promise<Result<PoolUser<typeof UsersUserPool>, WaldeError>> = bob.create().resolve();
    const updated: Promise<Result<void, WaldeError>> = bob.profile({ name: 'Bobby', attributes: { seats: 5 } }).update().resolve();
    const updatedById: Promise<Result<void, WaldeError>> = byId.profile({ name: 'Bobby' }).update().resolve();
    const added: Promise<Result<void, WaldeError>> = bob.group('admin').add().resolve();
    const removed: Promise<Result<void, WaldeError>> = bob.group('admin').remove().resolve();
    const addedById: Promise<Result<void, WaldeError>> = byId.group('admin').add().resolve();
    const disabled: Promise<Result<void, WaldeError>> = bob.disable().resolve();
    const enabled: Promise<Result<void, WaldeError>> = bob.enable().resolve();
    const signedOut: Promise<Result<void, WaldeError>> = bob.signOut().resolve();
    const reset: Promise<Result<void, WaldeError>> = bob.resetPassword().resolve();
    const deleted: Promise<Result<void, WaldeError>> = bob.delete().resolve();
    const deletedById: Promise<Result<void, WaldeError>> = byId.delete().resolve();
    const accounts = bob.linkedAccounts();
    const linkCode: Promise<Result<SiteUserLinkCode, WaldeError>> = accounts.createCode({ channel: 'whatsapp' }).resolve();
    const linked: Promise<Result<readonly SiteUserAccount[], WaldeError>> = accounts.list().resolve();
    const left: Promise<Result<readonly SiteUserAccount[], WaldeError>> = accounts.unlink({ id: '01KDR6M8Q4T0V6X2Y9ZABCDEFG' }).resolve();
    // @ts-expect-error — no such channel
    accounts.createCode({ channel: 'sms' });
    // @ts-expect-error — an account is named by its id
    accounts.unlink('01KDR6M8Q4T0V6X2Y9ZABCDEFG');

    // Helpers accept superset clients.
    await inviteUserHelper(this.cloud(), 'alice@acme.com');
    await readUserHelper(this.cloud(), 'alice@acme.com');

    // Invalid selector { username } refused.
    // @ts-expect-error — username selector does not exist
    users.user({ username: 'bob' });
    // Mixed selector refused.
    // @ts-expect-error — cannot specify both email and id
    users.user({ email: 'bob@acme.com', id: 'sub-1' });
    // create() is not reachable from user({ id }).
    // @ts-expect-error — create does not exist on id selector
    byId.create();
    // email in profile refused.
    // @ts-expect-error — email cannot be set in profile()
    bob.profile({ email: 'other@acme.com' });
    // Unknown group name refused.
    // @ts-expect-error — unknown group name
    bob.group('unknown');
    // @ts-expect-error — unknown group name
    users.group('unknown');
    // @ts-expect-error — unknown group name
    bob.groups('unknown');
    // Unknown attribute refused.
    // @ts-expect-error — unknown custom attribute
    bob.profile({ attributes: { nonexistent: 'x' } });
    // Wrong attribute type refused.
    // @ts-expect-error — seats expects number, not string
    bob.profile({ attributes: { seats: 'five' } });
    // update() is not reachable after groups().
    // @ts-expect-error — update not available after groups()
    bob.groups('editor').update();

    void got;
    void gotById;
    void page;
    void groupPage;
    void created;
    void createdNoProfile;
    void updated;
    void updatedById;
    void added;
    void removed;
    void addedById;
    void disabled;
    void enabled;
    void signedOut;
    void reset;
    void deleted;
    void deletedById;
  }
}

// 2. Per-capability gating and exact TS2684 refusal literals.
class InviteOnlyApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [UsersUserPool.grant().invite()];

  async handler(): Promise<void> {
    const users = this.cloud().userPool(UsersUserPool);
    const bob = users.user({ email: 'bob@acme.com' });

    await bob.create().resolve();
    await inviteUserHelper(this.cloud(), 'bob@acme.com');

    // Exact TS2684 refusal literal for single missing capability.
    type DeleteThis = ThisParameterType<typeof bob.delete>;
    assertTrue<
      AssertEqual<
        DeleteThis,
        'missing permission: add .grant().delete() for this user pool to readonly permissions'
      >
    >();

    // Refusal literal for groups(...).create() names both capabilities required in table order.
    const withGroups = bob.groups('editor');
    type CreateWithGroupsRefusal = ThisParameterType<typeof withGroups.create>;
    assertTrue<
      AssertEqual<
        CreateWithGroupsRefusal,
        'missing permission: add .grant().invite().manageGroups() for this user pool to readonly permissions'
      >
    >();

    // @ts-expect-error — missing delete()
    bob.delete();
    // @ts-expect-error — missing read()
    bob.get();
    // @ts-expect-error — missing read()
    users.users();
    // @ts-expect-error — missing read()
    users.group('editor').users();
    // @ts-expect-error — missing manageGroups()
    bob.groups('editor').create();
    // @ts-expect-error — missing updateProfile()
    bob.profile({ name: 'Bob' }).update();
    // @ts-expect-error — missing manageGroups()
    bob.group('editor').add();
    // @ts-expect-error — missing manageGroups()
    bob.group('editor').remove();
    // @ts-expect-error — missing suspend()
    bob.disable();
    // @ts-expect-error — missing suspend()
    bob.enable();
    // @ts-expect-error — missing revokeSessions()
    bob.signOut();
    // @ts-expect-error — missing resetPassword()
    bob.resetPassword();
    type LinkedAccountsRefusal = ThisParameterType<typeof bob.linkedAccounts>;
    assertTrue<
      AssertEqual<
        LinkedAccountsRefusal,
        'missing permission: add .grant().linkAccounts() for this user pool to readonly permissions'
      >
    >();
    // @ts-expect-error — missing linkAccounts()
    bob.linkedAccounts();
    // @ts-expect-error — StaffUserPool is not granted
    this.cloud().userPool(StaffUserPool);
    // @ts-expect-error — helper requires read, handler holds invite only
    readUserHelper(this.cloud(), 'bob@acme.com');
  }
}

// 3. Two-capability TS2684 refusal literal when BOTH invite and manage-groups are missing.
class ReadOnlyApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [UsersUserPool.grant().read()];

  async handler(): Promise<void> {
    const users = this.cloud().userPool(UsersUserPool);
    const bob = users.user({ email: 'bob@acme.com' });
    const withGroups = bob.groups('admin');

    type CreateWithGroupsMissingBoth = ThisParameterType<typeof withGroups.create>;
    assertTrue<
      AssertEqual<
        CreateWithGroupsMissingBoth,
        'missing permission: add .grant().invite().manageGroups() for this user pool to readonly permissions'
      >
    >();

    // @ts-expect-error — missing both invite() and manageGroups()
    withGroups.create();

    await bob.get().resolve();
    await users.user({ id: 'sub-1' }).get().resolve();
    await users.users().resolve();
    await users.group('admin').users().resolve();
  }
}

// 4. Separate capabilities (update-profile, manage-groups, suspend, revoke-sessions, reset-password, delete)
// and user({ id }) requiring read alongside the mutation capability.
class DeleteOnlyApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [UsersUserPool.grant().delete()];

  async handler(): Promise<void> {
    const users = this.cloud().userPool(UsersUserPool);
    await users.user({ email: 'bob@acme.com' }).delete().resolve();

    // Deleting by { id } requires read() alongside delete() (ListUsers lookup for sub -> Username).
    const byId = users.user({ id: 'sub-1' });
    type DeleteByIdThis = ThisParameterType<typeof byId.delete>;
    assertTrue<
      AssertEqual<
        DeleteByIdThis,
        'missing permission: add .grant().read().delete() for this user pool to readonly permissions'
      >
    >();
    // @ts-expect-error — deleting by id requires read() as well
    byId.delete();
  }
}

// 5. Required custom attributes enforced on create().
class StaffInviteApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [StaffUserPool.grant().invite().manageGroups()];

  async handler(): Promise<void> {
    const staff = this.cloud().userPool(StaffUserPool);
    const ada = staff.user({ email: 'ada@acme.com' });

    // Compiles when all required attributes (department, badgeNumber) are provided.
    await ada
      .profile({ name: 'Ada', attributes: { department: 'Eng', badgeNumber: 42 } })
      .create()
      .resolve();
    await ada
      .profile({ attributes: { department: 'Eng', badgeNumber: 42, notes: 'lead' } })
      .groups('ops')
      .create()
      .resolve();
    await ada
      .groups('ops')
      .profile({ attributes: { department: 'Eng', badgeNumber: 42 } })
      .create()
      .resolve();

    // Refused when no profile is supplied.
    // @ts-expect-error — missing required attributes department and badgeNumber
    ada.create();
    // Refused when only one of two required attributes is supplied.
    // @ts-expect-error — missing required attribute badgeNumber
    ada.profile({ attributes: { department: 'Eng' } }).create();
    // Refused when only optional attribute is supplied.
    // @ts-expect-error — missing required attributes
    ada.profile({ attributes: { notes: 'hi' } }).create();
  }
}

// 6. Wide base defaults: a bare WaldeUserPool subclass has no groups and no custom attributes.
class BarePoolApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [BareUserPool.grant().read().invite().updateProfile().manageGroups()];

  async handler(): Promise<void> {
    const bare = this.cloud().userPool(BareUserPool);
    const u = bare.user({ email: 'bare@acme.com' });

    await u.create().resolve();
    await u.profile({ name: 'Bare' }).update().resolve();

    // @ts-expect-error — BareUserPool declares no groups
    bare.group('admin');
    // @ts-expect-error — BareUserPool declares no groups
    u.group('admin');
    // @ts-expect-error — BareUserPool declares no groups
    u.groups('admin');
    // @ts-expect-error — BareUserPool declares no custom attributes
    u.profile({ attributes: { foo: 'bar' } });
  }
}

// 7. Split grants for the same pool merge into the union of their capabilities.
class SplitUserPoolGrantsApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [
    UsersUserPool.grant().read(),
    UsersUserPool.grant().invite(),
    UsersUserPool.grant().manageGroups(),
  ];

  async handler(): Promise<void> {
    const users = this.cloud().userPool(UsersUserPool);
    await users.user({ email: 'alice@acme.com' }).groups('editor').create().resolve();
    await readUserHelper(this.cloud(), 'alice@acme.com');
    await inviteUserHelper(this.cloud(), 'alice@acme.com');
  }
}

void readAndStoreHelper;
void FullAdminApi;
void InviteOnlyApi;
void ReadOnlyApi;
void DeleteOnlyApi;
void StaffInviteApi;
void BarePoolApi;
void SplitUserPoolGrantsApi;
