import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WaldeUserAttribute } from '@/sdk/domain/entities/user-attribute';
import { WaldeUserGroup } from '@/sdk/domain/entities/user-group';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import { UserPoolDefinitionReader } from '@/sdk/domain/entities/user-pool-definition-reader';
import {
  WaldeConfigurationError,
  WaldeUserPoolEngineError,
  WaldeUserPoolUserError,
} from '@/sdk/domain/errors';
import {
  LocalFileUserPoolAdminEngine,
  generateTemporaryPassword,
} from '../local-file-user-pool-admin-engine';
import { LocalFileUserPoolAdminEngineFactory } from '../local-file-user-pool-admin-engine-factory';
import { LocalUserPoolStore } from '../local-user-pool-store';

class UsersUserPool extends WaldeUserPool {
  static readonly groups = {
    admin: WaldeUserGroup.group(),
    editor: WaldeUserGroup.group(),
  };
  static readonly attributes = {
    department: WaldeUserAttribute.string(),
    seats: WaldeUserAttribute.number().optional(),
  };
  static readonly passwordPolicy = {
    minimumLength: 14,
    requireUppercase: true,
    requireLowercase: true,
    requireNumbers: true,
    requireSymbols: true,
  };
}

class UndeclaredUserPool extends WaldeUserPool {}

describe('LocalFileUserPoolAdminEngine', () => {
  let tmpDir: string;
  let store: LocalUserPoolStore;
  let lines: string[];
  let engine: LocalFileUserPoolAdminEngine;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-local-pool-admin-'));
    const definition = new UserPoolDefinitionReader().fromClass(UsersUserPool);
    store = new LocalUserPoolStore(path.join(tmpDir, 'users'), definition);
    await store.reconcile();
    lines = [];
    engine = new LocalFileUserPoolAdminEngine({
      store,
      log: {
        writeLine(line: string): void {
          lines.push(line);
        },
      },
    });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('generates temporary passwords meeting minimum length (>= 12 or policy) and every required character class', () => {
    for (let i = 0; i < 25; i += 1) {
      const pw = generateTemporaryPassword({
        minimumLength: 8,
        requireUppercase: true,
        requireLowercase: true,
        requireNumbers: true,
        requireSymbols: false,
      });
      expect(pw.length).toBe(12);
      expect(/[A-Z]/.test(pw)).toBe(true);
      expect(/[a-z]/.test(pw)).toBe(true);
      expect(/[0-9]/.test(pw)).toBe(true);
    }

    for (let i = 0; i < 25; i += 1) {
      const pw = generateTemporaryPassword({
        minimumLength: 16,
        requireUppercase: true,
        requireLowercase: true,
        requireNumbers: true,
        requireSymbols: true,
      });
      expect(pw.length).toBe(16);
      expect(/[A-Z]/.test(pw)).toBe(true);
      expect(/[a-z]/.test(pw)).toBe(true);
      expect(/[0-9]/.test(pw)).toBe(true);
      expect(/[!@#$%^&*\-_+=]/.test(pw)).toBe(true);
    }
  });

  it('covers create, duplicate refusal, get, update, groups, pagination, disable/enable, signOut, resetPassword, and delete', async () => {
    // Invite alice and bob.
    const createdAlice = await engine.createUser({
      email: 'alice@example.com',
      name: 'Alice',
      language: undefined,
      attributes: { department: 'Eng', seats: '5' },
    });
    expect(createdAlice.isOk()).toBe(true);
    const alice = createdAlice.unwrap();
    expect(alice.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(alice.username).toBe('alice@example.com');
    expect(alice.email).toBe('alice@example.com');
    expect(alice.emailVerified).toBe(true);
    expect(alice.status).toBe('invited');
    expect(alice.enabled).toBe(true);
    expect(alice.attributes).toEqual({ department: 'Eng', seats: '5' });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^Local auth \(users\): temporary password for alice@example\.com is .{14}$/);

    // Stored record keeps only SRP salt + verifier, never the password.
    const rawAlice = (await store.findBySub(alice.id)).value;
    expect(rawAlice.status).toBe('FORCE_CHANGE_PASSWORD');
    expect(rawAlice.srp.salt.length).toBeGreaterThan(0);
    expect(rawAlice.srp.verifier.length).toBeGreaterThan(0);

    // Duplicate email rejected with user-exists.
    const dup = await engine.createUser({
      email: 'alice@example.com',
      name: undefined,
      language: undefined,
      attributes: { department: 'Eng' },
    });
    expect(dup.isErr()).toBe(true);
    expect(dup.error).toBeInstanceOf(WaldeUserPoolUserError);
    expect((dup.error as WaldeUserPoolUserError).reason).toBe('user-exists');

    const bob = (
      await engine.createUser({
        email: 'bob@example.com',
        name: 'Bob',
        language: undefined,
        attributes: { department: 'Ops' },
      })
    ).unwrap();

    // Update profile by id.
    expect(
      (
        await engine.updateUserAttributes({
          identity: { by: 'id', value: alice.id },
          name: 'Alice Smith',
          language: 'it',
          attributes: { seats: '10' },
        })
      ).isOk(),
    ).toBe(true);

    const renamed = (await engine.getUser({ by: 'id', value: alice.id })).unwrap();
    expect(renamed.isSome() && renamed.value).toMatchObject({ name: 'Alice Smith', language: 'it', attributes: { department: 'Eng', seats: '10' } });

    // Group add (idempotent), unknown group refusal, group remove (idempotent on non-member & missing group).
    expect(
      (
        await engine.addUserToGroup({
          identity: { by: 'email', value: 'alice@example.com' },
          groupName: 'admin',
        })
      ).isOk(),
    ).toBe(true);
    expect(
      (
        await engine.addUserToGroup({
          identity: { by: 'email', value: 'alice@example.com' },
          groupName: 'admin',
        })
      ).isOk(),
    ).toBe(true);
    expect(
      (
        await engine.addUserToGroup({
          identity: { by: 'email', value: 'bob@example.com' },
          groupName: 'admin',
        })
      ).isOk(),
    ).toBe(true);

    const unknownGroup = await engine.addUserToGroup({
      identity: { by: 'email', value: 'alice@example.com' },
      groupName: 'ghost',
    });
    expect(unknownGroup.isErr()).toBe(true);
    expect((unknownGroup.error as WaldeUserPoolUserError).reason).toBe('group-not-found');

    // Pagination on listUsers and listUsersInGroup.
    const page1 = (await engine.listUsers({ limit: 1, cursor: undefined })).unwrap();
    expect(page1.items).toHaveLength(1);
    expect(page1.nextCursor.length).toBeGreaterThan(0);
    const page2 = (await engine.listUsers({ limit: 1, cursor: page1.nextCursor })).unwrap();
    expect(page2.items).toHaveLength(1);
    expect(page2.nextCursor).toBe('');
    expect([...page1.items, ...page2.items].map((u) => u.email).sort()).toEqual([
      'alice@example.com',
      'bob@example.com',
    ]);

    const gPage1 = (
      await engine.listUsersInGroup({ groupName: 'admin', limit: 1, cursor: undefined })
    ).unwrap();
    expect(gPage1.items).toHaveLength(1);
    expect(gPage1.nextCursor.length).toBeGreaterThan(0);
    const gPage2 = (
      await engine.listUsersInGroup({ groupName: 'admin', limit: 1, cursor: gPage1.nextCursor })
    ).unwrap();
    expect(gPage2.items).toHaveLength(1);
    expect(gPage2.nextCursor).toBe('');

    expect(
      (
        await engine.removeUserFromGroup({
          identity: { by: 'id', value: alice.id },
          groupName: 'editor',
        })
      ).isOk(),
    ).toBe(true);
    expect(
      (
        await engine.removeUserFromGroup({
          identity: { by: 'id', value: alice.id },
          groupName: 'admin',
        })
      ).isOk(),
    ).toBe(true);

    // Disable, enable, signOut (clears sessions).
    await store.saveUser({
      ...(await store.findBySub(alice.id)).value,
      status: 'CONFIRMED',
      sessions: [
        {
          id: 'sess-1',
          refreshTokenSha256: 'abc',
          issuedAt: '2026-12-13T10:00:00.000Z',
          expiresAt: '2027-01-12T10:00:00.000Z',
        },
      ],
    });
    expect((await engine.disableUser({ by: 'id', value: alice.id })).isOk()).toBe(true);
    expect((await store.findBySub(alice.id)).value.enabled).toBe(false);
    expect((await engine.enableUser({ by: 'id', value: alice.id })).isOk()).toBe(true);
    expect((await store.findBySub(alice.id)).value.enabled).toBe(true);

    expect((await engine.globalSignOut({ by: 'id', value: alice.id })).isOk()).toBe(true);
    expect((await store.findBySub(alice.id)).value.sessions).toEqual([]);

    // resetPassword refuses FORCE_CHANGE_PASSWORD (bob) and succeeds on CONFIRMED (alice).
    const resetInvited = await engine.resetPassword({ by: 'id', value: bob.id });
    expect(resetInvited.isErr()).toBe(true);
    expect(resetInvited.error).toBeInstanceOf(WaldeUserPoolEngineError);
    expect((resetInvited.error as WaldeUserPoolEngineError).errorName).toBe('NotAuthorizedException');

    const linesBeforeReset = lines.length;
    expect((await engine.resetPassword({ by: 'id', value: alice.id })).isOk()).toBe(true);
    const afterReset = (await store.findBySub(alice.id)).value;
    expect(afterReset.status).toBe('RESET_REQUIRED');
    expect(afterReset.codes).toHaveLength(1);
    expect(afterReset.codes[0].purpose).toBe('reset-password');
    expect(lines[linesBeforeReset]).toMatch(
      /^Local auth \(users\): password reset code for alice@example\.com is \d{6}$/,
    );

    // Delete removes user.
    expect((await engine.deleteUser({ by: 'email', value: 'bob@example.com' })).isOk()).toBe(true);
    const missingBob = (await engine.getUser({ by: 'id', value: bob.id })).unwrap();
    expect(missingBob.isNone()).toBe(true);
  });

  it('factory resolves declared pools and refuses undeclared ones with WaldeConfigurationError', async () => {
    const reader = new UserPoolDefinitionReader();
    const usersDef = reader.fromClass(UsersUserPool);
    const undeclaredDef = reader.fromClass(UndeclaredUserPool);
    const factory = new LocalFileUserPoolAdminEngineFactory({
      root: tmpDir,
      definitions: [usersDef],
    });

    const okEngine = await factory.engineOf(usersDef);
    expect(okEngine.isOk()).toBe(true);

    const refused = await factory.engineOf(undeclaredDef);
    expect(refused.isErr()).toBe(true);
    expect(refused.error).toBeInstanceOf(WaldeConfigurationError);
    expect(refused.error.message).toContain('undeclared');
  });
});
