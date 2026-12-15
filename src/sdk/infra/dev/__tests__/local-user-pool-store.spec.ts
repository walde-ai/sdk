import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { WaldeUserAttribute } from '@/sdk/domain/entities/user-attribute';
import { WaldeUserGroup } from '@/sdk/domain/entities/user-group';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import { UserPoolDefinitionReader } from '@/sdk/domain/entities/user-pool-definition-reader';
import { WaldeConfigurationError, WaldeValidationError } from '@/sdk/domain/errors';
import { LocalUserPoolStore } from '../local-user-pool-store';

const TEMP_DIRS: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-local-pool-store-'));
  TEMP_DIRS.push(dir);
  return dir;
}

afterEach(() => {
  while (TEMP_DIRS.length > 0) {
    const dir = TEMP_DIRS.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('LocalUserPoolStore', () => {
  const reader = new UserPoolDefinitionReader();

  it('creates pool.json once without signingKey, creates auth/ and users/, and preserves identity across reconciles', async () => {
    class SupportAgentsUserPool extends WaldeUserPool {
      static readonly groups = {
        admin: WaldeUserGroup.group(),
        legacy: WaldeUserGroup.group().unprotected(),
      };
      static readonly attributes = {
        companyName: WaldeUserAttribute.string(),
        plan: WaldeUserAttribute.string().optional(),
      };
    }

    const poolDir = path.join(createTempDir(), 'support-agents');
    const definition = reader.fromClass(SupportAgentsUserPool);
    const store = new LocalUserPoolStore(poolDir, definition);

    const first = await store.reconcile();
    expect(first.apiVersion).toBe('2026-12-12');
    expect(first.name).toBe('support-agents');
    expect(first.userPoolId).toBe('local_SupportAgents');
    expect(first.clientId).toMatch(/^[a-z0-9]{26}$/);
    expect('signingKey' in (first as unknown as Record<string, unknown>)).toBe(false);
    expect(fs.existsSync(path.join(poolDir, 'auth'))).toBe(true);
    expect(fs.existsSync(path.join(poolDir, 'users'))).toBe(true);

    const second = await store.reconcile();
    expect(second.clientId).toBe(first.clientId);
    expect(second.userPoolId).toBe(first.userPoolId);
  });

  it('creates users atomically with all 12 fields, resolves by sub or case-insensitive email, and enforces uniqueness and immutability', async () => {
    class UsersUserPool extends WaldeUserPool {}

    const poolDir = path.join(createTempDir(), 'users');
    const store = new LocalUserPoolStore(poolDir, reader.fromClass(UsersUserPool));
    await store.reconcile();

    const created = await store.createUser({
      email: 'Ada.Lovelace@Example.COM',
      attributes: {
        email: 'ada.lovelace@example.com',
        email_verified: 'true',
        name: 'Ada Lovelace',
        'custom:plan': 'pro',
      },
      status: 'FORCE_CHANGE_PASSWORD',
      enabled: true,
      groups: ['editor', 'admin'],
      srp: { salt: '0123456789abcdef0123456789abcdef', verifier: 'deadbeef' },
      codes: [],
      totp: { state: 'none', secret: '' },
      sessions: [],
    });

    expect(created.apiVersion).toBe('2026-12-12');
    expect(created.username).toBe('ada.lovelace@example.com');
    expect(created.groups).toEqual(['admin', 'editor']);
    expect(created.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(created.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

    const bySub = await store.findBySub(created.sub);
    expect(bySub.isSome()).toBe(true);
    if (bySub.isSome()) {
      expect(bySub.value.username).toBe('ada.lovelace@example.com');
    }

    const byEmail = await store.findByEmail('ADA.LOVELACE@example.com');
    expect(byEmail.isSome()).toBe(true);
    if (byEmail.isSome()) {
      expect(byEmail.value.sub).toBe(created.sub);
    }

    // Duplicate email (any capitalization) is refused.
    await expect(
      store.createUser({
        email: 'ADA.LOVELACE@EXAMPLE.COM',
        attributes: { email: 'ada.lovelace@example.com' },
        status: 'CONFIRMED',
        enabled: true,
        groups: [],
        srp: { salt: 'aa', verifier: 'bb' },
        codes: [],
        totp: { state: 'none', secret: '' },
        sessions: [],
      }),
    ).rejects.toBeInstanceOf(WaldeValidationError);

    // Immutable email and username cannot be changed.
    await expect(
      store.saveUser({
        ...created,
        attributes: { ...created.attributes, email: 'other@example.com' },
      }),
    ).rejects.toBeInstanceOf(WaldeValidationError);

    await expect(
      store.saveUser({
        ...created,
        username: 'other@example.com',
      }),
    ).rejects.toBeInstanceOf(WaldeValidationError);

    // Updating mutable attributes succeeds and leaves no leftover temp files.
    const saved = await store.saveUser({
      ...created,
      attributes: { ...created.attributes, name: 'Countess Ada' },
    });
    expect(saved.attributes.name).toBe('Countess Ada');
    const filesInUsers = fs.readdirSync(path.join(poolDir, 'users'));
    expect(filesInUsers).toEqual([`${created.sub}.json`]);
  });

  it('refuses removed attribute, retyped attribute, new required attribute, optional->required, and removed protected group; drops unprotected group and prunes users', async () => {
    const poolDir = path.join(createTempDir(), 'users');

    const makeDef = (PoolClass: typeof WaldeUserPool) => {
      Object.defineProperty(PoolClass, 'name', { value: 'UsersUserPool' });
      return reader.fromModule({ UsersUserPool: PoolClass }, 'dev/cloud/src/user-pools/users.ts');
    };

    const initial = makeDef(
      class extends WaldeUserPool {
        static readonly groups = {
          admin: WaldeUserGroup.group(),
          legacy: WaldeUserGroup.group().unprotected(),
        };
        static readonly attributes = {
          companyName: WaldeUserAttribute.string().optional(),
        };
      },
    );
    const initialStore = new LocalUserPoolStore(poolDir, initial);
    const meta = await initialStore.reconcile();
    const user = await initialStore.createUser({
      email: 'bob@example.com',
      attributes: { email: 'bob@example.com', email_verified: 'true' },
      status: 'CONFIRMED',
      enabled: true,
      groups: ['admin', 'legacy'],
      srp: { salt: 'aa', verifier: 'bb' },
      codes: [],
      totp: { state: 'none', secret: '' },
      sessions: [],
    });

    // 1. Removed attribute -> refused with reset hint.
    await expect(
      new LocalUserPoolStore(
        poolDir,
        makeDef(
          class extends WaldeUserPool {
            static readonly groups = { admin: WaldeUserGroup.group() };
            static readonly attributes = {};
          },
        ),
      ).reconcile(),
    ).rejects.toThrow(/delete dev\/cloud\/\.walde\/user-pools\/users to start the local pool over/);

    // 2. Retyped attribute -> refused.
    await expect(
      new LocalUserPoolStore(
        poolDir,
        makeDef(
          class extends WaldeUserPool {
            static readonly groups = { admin: WaldeUserGroup.group() };
            static readonly attributes = { companyName: WaldeUserAttribute.number().optional() };
          },
        ),
      ).reconcile(),
    ).rejects.toBeInstanceOf(WaldeConfigurationError);

    // 3. New required attribute -> refused.
    await expect(
      new LocalUserPoolStore(
        poolDir,
        makeDef(
          class extends WaldeUserPool {
            static readonly groups = { admin: WaldeUserGroup.group() };
            static readonly attributes = {
              companyName: WaldeUserAttribute.string().optional(),
              org: WaldeUserAttribute.string(),
            };
          },
        ),
      ).reconcile(),
    ).rejects.toBeInstanceOf(WaldeConfigurationError);

    // 4. Optional turned required -> refused.
    await expect(
      new LocalUserPoolStore(
        poolDir,
        makeDef(
          class extends WaldeUserPool {
            static readonly groups = { admin: WaldeUserGroup.group() };
            static readonly attributes = { companyName: WaldeUserAttribute.string() };
          },
        ),
      ).reconcile(),
    ).rejects.toBeInstanceOf(WaldeConfigurationError);

    // 5. Protected group removed -> refused.
    await expect(
      new LocalUserPoolStore(
        poolDir,
        makeDef(
          class extends WaldeUserPool {
            static readonly groups = { legacy: WaldeUserGroup.group().unprotected() };
            static readonly attributes = { companyName: WaldeUserAttribute.string().optional() };
          },
        ),
      ).reconcile(),
    ).rejects.toBeInstanceOf(WaldeConfigurationError);

    // 6. Valid reconcile: adds optional attribute, drops unprotected `legacy`, prunes user membership.
    const nextStore = new LocalUserPoolStore(
      poolDir,
      makeDef(
        class extends WaldeUserPool {
          static readonly groups = { admin: WaldeUserGroup.group() };
          static readonly attributes = {
            companyName: WaldeUserAttribute.string().optional(),
            plan: WaldeUserAttribute.string().optional(),
          };
        },
      ),
    );
    const updatedMeta = await nextStore.reconcile();
    expect(updatedMeta.clientId).toBe(meta.clientId);
    expect(updatedMeta.groups).toEqual([{ name: 'admin', terminationProtection: true }]);
    expect(updatedMeta.attributes.map((a) => a.name)).toEqual(['companyName', 'plan']);

    const reloadedUser = await nextStore.findBySub(user.sub);
    expect(reloadedUser.isSome()).toBe(true);
    if (reloadedUser.isSome()) {
      expect(reloadedUser.value.groups).toEqual(['admin']);
    }
  });
});
