import { describe, expect, it } from 'vitest';

import { type Option, type Result, err, none, ok, some } from '@/std';
import { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { WaldeUserAttribute } from '@/sdk/domain/entities/user-attribute';
import { WaldeUserGroup } from '@/sdk/domain/entities/user-group';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import { UserPoolDefinitionReader } from '@/sdk/domain/entities/user-pool-definition-reader';
import {
  USER_POOL_OPERATIONS_TABLE,
  type UserPoolOperationName,
} from '@/sdk/domain/entities/user-pool-grant';
import {
  WaldeUserPoolAccessError,
  WaldeUserPoolEngineError,
  WaldeUserPoolUserError,
  WaldeValidationError,
  type WaldeError,
} from '@/sdk/domain/errors';
import type {
  CreatePoolUserEngineInput,
  IUserPoolAdminEngine,
  IUserPoolAdminEngineFactory,
  ListPoolGroupUsersEngineInput,
  ListPoolUsersEngineInput,
  PoolUserGroupMembershipEngineInput,
  RawPoolUser,
  RawPoolUserPage,
  RawPoolUserSummary,
  UpdatePoolUserAttributesEngineInput,
  UserPoolAdminIdentity,
} from '@/sdk/domain/ports/out/user-pool-admin-engine';
import { AddPoolUserToGroup } from '../add-pool-user-to-group';
import { DeletePoolUser } from '../delete-pool-user';
import { DisablePoolUser } from '../disable-pool-user';
import { EnablePoolUser } from '../enable-pool-user';
import { GetPoolUser } from '../get-pool-user';
import { guardUserPoolAccess } from '../guard-user-pool-access';
import { InvitePoolUser } from '../invite-pool-user';
import { ListPoolGroupUsers } from '../list-pool-group-users';
import { ListPoolUsers } from '../list-pool-users';
import { RemovePoolUserFromGroup } from '../remove-pool-user-from-group';
import { ResetPoolUserPassword } from '../reset-pool-user-password';
import { SignOutPoolUser } from '../sign-out-pool-user';
import { UpdatePoolUserProfile } from '../update-pool-user-profile';
import { UserPoolFuture } from '@/sdk/infra/futures/user-pool-future';

class UsersUserPool extends WaldeUserPool {
  static readonly groups = {
    admin: WaldeUserGroup.group(),
    editor: WaldeUserGroup.group(),
    member: WaldeUserGroup.group(),
  };
  static readonly attributes = {
    department: WaldeUserAttribute.string(),
    seats: WaldeUserAttribute.number().optional(),
    isVip: WaldeUserAttribute.boolean().optional(),
  };
}

class OtherUserPool extends WaldeUserPool {}

interface StoredFakeUser {
  id: string;
  username: string;
  email: string;
  emailVerified: boolean;
  name: string | undefined;
  language: string | undefined;
  status: 'unconfirmed' | 'confirmed' | 'invited' | 'reset-required' | 'unknown';
  enabled: boolean;
  groups: string[];
  attributes: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

class InMemoryFakeEngine implements IUserPoolAdminEngine {
  readonly users = new Map<string, StoredFakeUser>();
  readonly calls: Array<{ op: string; args: unknown }> = [];
  failOnGroupAdd: string | null = null;
  private counter = 0;

  private find(identity: UserPoolAdminIdentity): StoredFakeUser | undefined {
    for (const user of this.users.values()) {
      if (identity.by === 'email' && user.username === identity.value) {
        return user;
      }
      if (identity.by === 'id' && user.id === identity.value) {
        return user;
      }
    }
    return undefined;
  }

  private toSummary(user: StoredFakeUser): RawPoolUserSummary {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      emailVerified: user.emailVerified,
      name: user.name,
      language: user.language,
      status: user.status,
      enabled: user.enabled,
      attributes: { ...user.attributes },
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  async getUser(identity: UserPoolAdminIdentity): Promise<Result<Option<RawPoolUser>, WaldeError>> {
    this.calls.push({ op: 'getUser', args: identity });
    const found = this.find(identity);
    if (found === undefined) {
      return ok(none());
    }
    return ok(some({ ...this.toSummary(found), groups: [...found.groups] }));
  }

  async listUsers(input: ListPoolUsersEngineInput): Promise<Result<RawPoolUserPage, WaldeError>> {
    this.calls.push({ op: 'listUsers', args: input });
    const all = [...this.users.values()].map((u) => this.toSummary(u));
    const start = input.cursor ? Number.parseInt(input.cursor, 10) : 0;
    const limit = input.limit ?? 60;
    const page = all.slice(start, start + limit);
    const nextCursor = start + page.length < all.length ? String(start + page.length) : '';
    return ok({ items: page, nextCursor });
  }

  async listUsersInGroup(
    input: ListPoolGroupUsersEngineInput,
  ): Promise<Result<RawPoolUserPage, WaldeError>> {
    this.calls.push({ op: 'listUsersInGroup', args: input });
    const all = [...this.users.values()]
      .filter((u) => u.groups.includes(input.groupName))
      .map((u) => this.toSummary(u));
    const start = input.cursor ? Number.parseInt(input.cursor, 10) : 0;
    const limit = input.limit ?? 60;
    const page = all.slice(start, start + limit);
    const nextCursor = start + page.length < all.length ? String(start + page.length) : '';
    return ok({ items: page, nextCursor });
  }

  async createUser(
    input: CreatePoolUserEngineInput,
  ): Promise<Result<RawPoolUserSummary, WaldeError>> {
    this.calls.push({ op: 'createUser', args: input });
    if (this.find({ by: 'email', value: input.email }) !== undefined) {
      return err(new WaldeUserPoolUserError('user-exists', `User ${input.email} already exists.`));
    }
    this.counter += 1;
    const now = '2026-12-13T10:00:00.000Z';
    const user: StoredFakeUser = {
      id: `sub-${this.counter}`,
      username: input.email,
      email: input.email,
      emailVerified: true,
      name: input.name,
      language: input.language,
      status: 'invited',
      enabled: true,
      groups: [],
      attributes: { ...input.attributes },
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);
    return ok(this.toSummary(user));
  }

  async updateUserAttributes(
    input: UpdatePoolUserAttributesEngineInput,
  ): Promise<Result<void, WaldeError>> {
    this.calls.push({ op: 'updateUserAttributes', args: input });
    const found = this.find(input.identity);
    if (found === undefined) {
      return err(new WaldeUserPoolUserError('user-not-found', 'User not found.'));
    }
    if (input.name !== undefined) {
      found.name = input.name;
    }
    if (input.language !== undefined) {
      found.language = input.language;
    }
    found.attributes = { ...found.attributes, ...input.attributes };
    return ok(undefined);
  }

  async addUserToGroup(
    input: PoolUserGroupMembershipEngineInput,
  ): Promise<Result<void, WaldeError>> {
    this.calls.push({ op: 'addUserToGroup', args: input });
    if (this.failOnGroupAdd === input.groupName) {
      return err(
        new WaldeUserPoolUserError('group-not-found', `Group "${input.groupName}" not found.`),
      );
    }
    const found = this.find(input.identity);
    if (found === undefined) {
      return err(new WaldeUserPoolUserError('user-not-found', 'User not found.'));
    }
    if (!found.groups.includes(input.groupName)) {
      found.groups.push(input.groupName);
    }
    return ok(undefined);
  }

  async removeUserFromGroup(
    input: PoolUserGroupMembershipEngineInput,
  ): Promise<Result<void, WaldeError>> {
    this.calls.push({ op: 'removeUserFromGroup', args: input });
    const found = this.find(input.identity);
    if (found === undefined) {
      return err(new WaldeUserPoolUserError('user-not-found', 'User not found.'));
    }
    found.groups = found.groups.filter((g) => g !== input.groupName);
    return ok(undefined);
  }

  async disableUser(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>> {
    this.calls.push({ op: 'disableUser', args: identity });
    const found = this.find(identity);
    if (found === undefined) {
      return err(new WaldeUserPoolUserError('user-not-found', 'User not found.'));
    }
    found.enabled = false;
    return ok(undefined);
  }

  async enableUser(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>> {
    this.calls.push({ op: 'enableUser', args: identity });
    const found = this.find(identity);
    if (found === undefined) {
      return err(new WaldeUserPoolUserError('user-not-found', 'User not found.'));
    }
    found.enabled = true;
    return ok(undefined);
  }

  async globalSignOut(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>> {
    this.calls.push({ op: 'globalSignOut', args: identity });
    const found = this.find(identity);
    if (found === undefined) {
      return err(new WaldeUserPoolUserError('user-not-found', 'User not found.'));
    }
    return ok(undefined);
  }

  async resetPassword(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>> {
    this.calls.push({ op: 'resetPassword', args: identity });
    const found = this.find(identity);
    if (found === undefined) {
      return err(new WaldeUserPoolUserError('user-not-found', 'User not found.'));
    }
    found.status = 'reset-required';
    return ok(undefined);
  }

  async deleteUser(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>> {
    this.calls.push({ op: 'deleteUser', args: identity });
    const found = this.find(identity);
    if (found === undefined) {
      return err(new WaldeUserPoolUserError('user-not-found', 'User not found.'));
    }
    this.users.delete(found.id);
    return ok(undefined);
  }
}

describe('User pool backend interactors and runtime guard', () => {
  const definition = new UserPoolDefinitionReader().fromClass(UsersUserPool);

  const fullGrants = WaldeGrantSet.fromPermissions(
    [
      UsersUserPool.grant()
        .read()
        .invite()
        .updateProfile()
        .manageGroups()
        .suspend()
        .revokeSessions()
        .resetPassword()
        .delete(),
    ],
    'FullAdminApi',
  );

  it('guards every row of USER_POOL_OPERATIONS_TABLE on an empty grant set and wrong pool class', () => {
    const emptyGrants = WaldeGrantSet.fromPermissions([], 'RemoveMemberApi');
    const wrongPoolGrants = WaldeGrantSet.fromPermissions(
      [OtherUserPool.grant().read().invite().delete()],
      'WrongPoolApi',
    );

    for (const op of Object.keys(USER_POOL_OPERATIONS_TABLE) as UserPoolOperationName[]) {
      const refused = guardUserPoolAccess({
        definition,
        operation: op,
        grants: emptyGrants,
        requiresReadForIdLookup: false,
      });
      expect(refused).toBeInstanceOf(WaldeUserPoolAccessError);
      expect(refused!.handler).toBe('RemoveMemberApi');
      expect(refused!.pool).toBe('users');
      expect(refused!.poolClass).toBe('UsersUserPool');
      expect(refused!.operation).toBe(op);
      expect(refused!.missing).toEqual(USER_POOL_OPERATIONS_TABLE[op].requiredCapabilities);
      expect(refused!.grantedCapabilities).toEqual([]);

      const wrongRefused = guardUserPoolAccess({
        definition,
        operation: op,
        grants: wrongPoolGrants,
        requiresReadForIdLookup: false,
      });
      expect(wrongRefused).toBeInstanceOf(WaldeUserPoolAccessError);
    }

    const deleteRefused = guardUserPoolAccess({
      definition,
      operation: 'delete',
      grants: emptyGrants,
      requiresReadForIdLookup: false,
    });
    expect(deleteRefused!.message).toBe(
      'The Cloud API handler RemoveMemberApi does not grant delete on the user pool "users". Add UsersUserPool.grant().delete() to its readonly permissions.',
    );

    const createWithGroupsRefused = guardUserPoolAccess({
      definition,
      operation: 'create-with-groups',
      grants: emptyGrants,
      requiresReadForIdLookup: false,
    });
    expect(createWithGroupsRefused!.missing).toEqual(['invite', 'manage-groups']);
    expect(createWithGroupsRefused!.message).toBe(
      'The Cloud API handler RemoveMemberApi does not grant invite and manage-groups on the user pool "users". Add UsersUserPool.grant().invite().manageGroups() to its readonly permissions.',
    );

    // Addressing by { id } requires read alongside the mutation capability.
    const deleteOnlyGrants = WaldeGrantSet.fromPermissions(
      [UsersUserPool.grant().delete()],
      'DeleteOnlyApi',
    );
    expect(
      guardUserPoolAccess({
        definition,
        operation: 'delete',
        grants: deleteOnlyGrants,
        requiresReadForIdLookup: false,
      }),
    ).toBeNull();
    const deleteByIdRefused = guardUserPoolAccess({
      definition,
      operation: 'delete',
      grants: deleteOnlyGrants,
      requiresReadForIdLookup: true,
    });
    expect(deleteByIdRefused).toBeInstanceOf(WaldeUserPoolAccessError);
    expect(deleteByIdRefused!.missing).toEqual(['read']);
  });

  it('refuses ungranted operations BEFORE calling engineFactory.engineOf', async () => {
    let factoryCalled = false;
    const engineFactory: IUserPoolAdminEngineFactory = {
      async engineOf() {
        factoryCalled = true;
        return err(new WaldeUserPoolEngineError('ShouldNotRun', 'boom', undefined));
      },
    };
    const grants = WaldeGrantSet.fromPermissions([UsersUserPool.grant().read()], 'ReadOnlyApi');
    const result = await new DeletePoolUser({ engineFactory, grants }).execute({
      definition,
      identity: { by: 'email', value: 'alice@example.com' },
    });
    expect(result.isErr()).toBe(true);
    expect(result.error).toBeInstanceOf(WaldeUserPoolAccessError);
    expect(factoryCalled).toBe(false);
  });

  it('runs all 12 interactors with lowercased emails, attribute decoding, and group management', async () => {
    const fake = new InMemoryFakeEngine();
    const engineFactory: IUserPoolAdminEngineFactory = {
      async engineOf() {
        return ok(fake);
      },
    };
    const deps = { engineFactory, grants: fullGrants };

    // Invite with mixed-case email and groups.
    const invited = await new InvitePoolUser(deps).execute<typeof UsersUserPool>({
      definition,
      email: 'Alice@Example.COM',
      name: 'Alice',
      language: 'it',
      attributes: { department: 'Engineering', seats: '12', isVip: 'true' },
      groups: ['admin', 'editor'],
    });
    expect(invited.isOk()).toBe(true);
    const alice = invited.unwrap();
    expect(alice.id).toBe('sub-1');
    expect(alice.email).toBe('alice@example.com');
    expect(alice.username).toBe('alice@example.com');
    expect(alice.emailVerified).toBe(true);
    expect(alice.name.isSome() && alice.name.value).toBe('Alice');
    expect(alice.language).toEqual(some('it'));
    expect(alice.groups).toEqual(['admin', 'editor']);
    expect(alice.attributes.department).toBe('Engineering');
    expect(alice.attributes.seats.isSome() && alice.attributes.seats.value).toBe(12);
    expect(alice.attributes.isVip.isSome() && alice.attributes.isVip.value).toBe(true);

    // Get by mixed-case email and by id.
    const fetchedByEmailOpt = (
      await new GetPoolUser(deps).execute<typeof UsersUserPool>({
        definition,
        identity: { by: 'email', value: 'ALICE@EXAMPLE.COM' },
      })
    ).unwrap();
    expect(fetchedByEmailOpt.isSome()).toBe(true);
    expect(fetchedByEmailOpt.isSome() ? fetchedByEmailOpt.value.id : '').toBe('sub-1');
    expect(fake.calls[fake.calls.length - 1]).toEqual({
      op: 'getUser',
      args: { by: 'email', value: 'alice@example.com' },
    });

    const missing = await new GetPoolUser(deps).execute<typeof UsersUserPool>({
      definition,
      identity: { by: 'email', value: 'ghost@example.com' },
    });
    expect(missing.unwrap().isNone()).toBe(true);

    // List users & group users.
    const listed = await new ListPoolUsers(deps).execute<typeof UsersUserPool>({
      definition,
      limit: 10,
      cursor: undefined,
    });
    expect(listed.unwrap().items.map((u) => u.email)).toEqual(['alice@example.com']);

    const groupListed = await new ListPoolGroupUsers(deps).execute<typeof UsersUserPool>({
      definition,
      groupName: 'editor',
      limit: 10,
      cursor: undefined,
    });
    expect(groupListed.unwrap().items.map((u) => u.id)).toEqual(['sub-1']);

    // Update profile, add/remove group, disable/enable, signOut, resetPassword, delete.
    expect(
      (
        await new UpdatePoolUserProfile(deps).execute({
          definition,
          identity: { by: 'email', value: 'Alice@Example.com' },
          name: 'Alice Updated',
          language: 'en',
          attributes: { seats: '20' },
        })
      ).isOk(),
    ).toBe(true);
    expect(
      (
        await new AddPoolUserToGroup(deps).execute({
          definition,
          identity: { by: 'id', value: 'sub-1' },
          groupName: 'member',
        })
      ).isOk(),
    ).toBe(true);
    expect(
      (
        await new RemovePoolUserFromGroup(deps).execute({
          definition,
          identity: { by: 'email', value: 'ALICE@example.com' },
          groupName: 'editor',
        })
      ).isOk(),
    ).toBe(true);
    expect(
      (
        await new DisablePoolUser(deps).execute({
          definition,
          identity: { by: 'email', value: 'Alice@example.com' },
        })
      ).isOk(),
    ).toBe(true);
    expect(
      (
        await new EnablePoolUser(deps).execute({
          definition,
          identity: { by: 'email', value: 'Alice@example.com' },
        })
      ).isOk(),
    ).toBe(true);
    expect(
      (
        await new SignOutPoolUser(deps).execute({
          definition,
          identity: { by: 'email', value: 'Alice@example.com' },
        })
      ).isOk(),
    ).toBe(true);
    expect(
      (
        await new ResetPoolUserPassword(deps).execute({
          definition,
          identity: { by: 'email', value: 'Alice@example.com' },
        })
      ).isOk(),
    ).toBe(true);

    const afterMutationsOpt = (
      await new GetPoolUser(deps).execute<typeof UsersUserPool>({
        definition,
        identity: { by: 'id', value: 'sub-1' },
      })
    ).unwrap();
    expect(afterMutationsOpt.isSome()).toBe(true);
    const afterMutations = afterMutationsOpt.isSome() ? afterMutationsOpt.value : (null as never);
    expect(afterMutations.name.isSome() ? afterMutations.name.value : '').toBe('Alice Updated');
    expect(afterMutations.attributes.seats.isSome() ? afterMutations.attributes.seats.value : 0).toBe(20);
    expect(afterMutations.groups).toEqual(['admin', 'member']);
    expect(afterMutations.status).toBe('reset-required');
    expect(afterMutations.enabled).toBe(true);

    expect(
      (
        await new DeletePoolUser(deps).execute({
          definition,
          identity: { by: 'email', value: 'Alice@example.com' },
        })
      ).isOk(),
    ).toBe(true);
    expect(fake.users.size).toBe(0);
  });

  it('reports created user id and remaining groups when create() fails midway through group assignments', async () => {
    const fake = new InMemoryFakeEngine();
    fake.failOnGroupAdd = 'editor';
    const engineFactory: IUserPoolAdminEngineFactory = {
      async engineOf() {
        return ok(fake);
      },
    };
    const result = await new InvitePoolUser({ engineFactory, grants: fullGrants }).execute({
      definition,
      email: 'bob@example.com',
      name: 'Bob',
      attributes: { department: 'Sales' },
      groups: ['admin', 'editor', 'member'],
    });
    expect(result.isErr()).toBe(true);
    expect(result.error).toBeInstanceOf(WaldeUserPoolUserError);
    expect((result.error as WaldeUserPoolUserError).reason).toBe('group-not-found');
    expect(result.error.message).toContain('sub-1');
    expect(result.error.message).toContain('editor');
    expect(result.error.message).toContain('member');
    // User stayed created and received the first group.
    expect(fake.users.get('sub-1')?.groups).toEqual(['admin']);
  });

  it('writes the language of a user, and leaves alone what a profile does not name', async () => {
    const fake = new InMemoryFakeEngine();
    const pool = new UserPoolFuture<typeof UsersUserPool>({
      definition,
      engineFactory: () => ({ engineOf: async () => ok(fake) }),
      grants: fullGrants,
      openAccounts: { execute: () => { throw new Error('no account is asked for here'); } },
    });
    const anna = pool.user({ email: 'anna@example.com' });

    const created = await anna.profile({ name: 'Anna', attributes: { department: 'Sales' } }).create().resolve();
    expect(created.unwrap().language).toEqual(none());

    expect((await anna.profile({ language: 'it' }).update().resolve()).isOk()).toBe(true);
    expect(fake.calls.at(-1)).toEqual({
      op: 'updateUserAttributes',
      args: { identity: { by: 'email', value: 'anna@example.com' }, name: undefined, language: 'it', attributes: {} },
    });
    const read = (await anna.get().resolve()).unwrap();
    expect(read.isSome() && [read.value.name, read.value.language]).toEqual([some('Anna'), some('it')]);
  });

  it.each(['', 'IT', 'ita', 'it-IT', 39])('refuses the language %j', (language) => {
    const pool = new UserPoolFuture<typeof UsersUserPool>({
      definition,
      engineFactory: () => ({ engineOf: async () => ok(new InMemoryFakeEngine()) }),
      grants: fullGrants,
      openAccounts: { execute: () => { throw new Error('no account is asked for here'); } },
    });
    expect(() => pool.user({ email: 'anna@example.com' }).profile({ language } as never)).toThrow('"language" is two small letters, such as "it".');
  });

  it('validates selectors, limits, groups, profiles, and required attributes eagerly on UserPoolFuture', () => {
    const fake = new InMemoryFakeEngine();
    const future = new UserPoolFuture<typeof UsersUserPool>({
      definition,
      engineFactory: () => ({ engineOf: async () => ok(fake) }),
      grants: fullGrants,
      openAccounts: { execute: () => { throw new Error('no account is asked for here'); } },
    });

    expect(() => future.user({ email: 'bad-email' })).toThrow(WaldeValidationError);
    expect(() => future.user({ username: 'bob' } as never)).toThrow(WaldeValidationError);
    expect(() => future.user({ email: 'a@b.com', id: 'sub-1' } as never)).toThrow(WaldeValidationError);
    expect(() => future.users().limit(0)).toThrow(WaldeValidationError);
    expect(() => future.users().limit(61)).toThrow(WaldeValidationError);
    expect(() => future.group('nonexistent' as never)).toThrow(WaldeValidationError);
    expect(() => future.user({ email: 'a@b.com' }).profile({ email: 'x@y.com' } as never)).toThrow(
      WaldeValidationError,
    );
    expect(() =>
      future.user({ email: 'a@b.com' }).profile({ attributes: { unknown: 'x' } } as never),
    ).toThrow(WaldeValidationError);
    expect(() =>
      future.user({ email: 'a@b.com' }).profile({ attributes: { seats: 'not-num' } } as never),
    ).toThrow(WaldeValidationError);
    // Missing required attribute `department` at create().
    expect(() => future.user({ email: 'a@b.com' }).create()).toThrow(/department/);
    // Cannot create() from { id }.
    expect(() => future.user({ id: 'sub-1' }).create()).toThrow(WaldeValidationError);
  });
});
