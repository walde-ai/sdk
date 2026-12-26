import { describe, expect, test, vi } from 'vitest';

import { TenantFuture } from '@/sdk/infra/futures/tenant-future';
import { SessionContextFuture } from '@/sdk/infra/futures/session-context-future';
import { ProfileRepository } from '@/sdk/domain/ports/out/profile-repository';
import { SessionContextRepository } from '@/sdk/domain/ports/out/session-context-repository';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';

/**
 * The session-context surface's scope navigation (spec
 * issues/2026-10-25-agent-session-context): the nested futures are pure
 * navigation (they refuse direct resolution), and the four profile
 * operations and the boot read ride their repositories one-to-one.
 */

const admin = {} as WaldeAdmin;

describe('tenant scope navigation', () => {
  test('tenant() navigates to profile() and user().profile(); the scope futures refuse direct resolution', async () => {
    const repo = {} as ProfileRepository;
    const tenant = new TenantFuture({ parent: admin, profileRepo: repo });

    await expect(tenant.resolve()).rejects.toThrow(/not directly resolvable/);
    await expect(tenant.user().resolve()).rejects.toThrow(/not directly resolvable/);
    await expect(tenant.profile().resolve()).rejects.toThrow(/not directly resolvable — call get or set/);
    await expect(tenant.user().profile().resolve()).rejects.toThrow(/not directly resolvable — call get or set/);
  });

  test('profile().get() and profile().set() ride the repository ops one-to-one', async () => {
    const getTenantProfile = vi.fn(async () => ({ description: 'A family-run hotel.' }));
    const setTenantProfile = vi.fn(async () => ({ description: 'Bella Vista hotel.' }));
    const repo: ProfileRepository = {
      getTenantProfile,
      setTenantProfile,
      getUserProfile: vi.fn(),
      setUserProfile: vi.fn(),
    };

    const got = await new TenantFuture({ parent: admin, profileRepo: repo }).profile().get().resolve();
    expect(got.isOk()).toBe(true);
    expect(getTenantProfile).toHaveBeenCalledTimes(1);

    const set = await new TenantFuture({ parent: admin, profileRepo: repo })
      .profile()
      .set({ description: 'Bella Vista hotel.', author: { name: 'Chief of Staff' } })
      .resolve();
    expect(set.isOk()).toBe(true);
    expect(set.unwrap().description).toBe('Bella Vista hotel.');
    expect(setTenantProfile).toHaveBeenCalledWith({
      description: 'Bella Vista hotel.',
      author: { name: 'Chief of Staff' },
    });
  });

  test('user().profile().get()/set() ride the user repository ops one-to-one', async () => {
    const getUserProfile = vi.fn(async () => ({
      email: 'marco@bellavista.example',
      firstName: 'Marco',
      lastName: 'Rossi',
      language: 'it',
      description: 'Prefers brevity.',
    }));
    const setUserProfile = vi.fn(async () => ({
      email: 'marco@bellavista.example',
      firstName: 'Marco',
      lastName: 'Rossi',
      language: 'it',
      description: 'Updated.',
    }));
    const repo: ProfileRepository = {
      getTenantProfile: vi.fn(),
      setTenantProfile: vi.fn(),
      getUserProfile,
      setUserProfile,
    };

    const got = await new TenantFuture({ parent: admin, profileRepo: repo }).user().profile().get().resolve();
    expect(got.unwrap().lastName).toBe('Rossi');

    const set = await new TenantFuture({ parent: admin, profileRepo: repo })
      .user()
      .profile()
      .set({ firstName: 'Marco', lastName: 'Rossi', language: 'it', description: 'Updated.', author: { name: 'Chief of Staff' } })
      .resolve();
    expect(set.unwrap().description).toBe('Updated.');
    expect(setUserProfile).toHaveBeenCalledWith({
      firstName: 'Marco',
      lastName: 'Rossi',
      language: 'it',
      description: 'Updated.',
      author: { name: 'Chief of Staff' },
    });
  });

  test('repository failures surface as err with the message', async () => {
    const repo: ProfileRepository = {
      getTenantProfile: vi.fn(async () => {
        throw new Error('author is required for agent (run-token) callers');
      }),
      setTenantProfile: vi.fn(),
      getUserProfile: vi.fn(),
      setUserProfile: vi.fn(),
    };
    const result = await new TenantFuture({ parent: admin, profileRepo: repo }).profile().get().resolve();
    expect(result.isErr()).toBe(true);
    expect(String(result.error)).toContain('author is required');
  });
});

describe('session context boot read', () => {
  test('sessionContext().get() resolves the flat aggregate; the future itself refuses resolution', async () => {
    const get = vi.fn(async () => ({
      tenantDescription: 'A retailer.',
      openerEmail: 'marco@example.com',
      user: { firstName: 'Marco', lastName: 'Rossi', language: 'it', description: '' },
      businessAgents: [{ name: 'Support', project: 'Shop', address: '@support', description: 'Answers questions about orders.' }],
    }));
    const repo: SessionContextRepository = { get };

    const future = new SessionContextFuture({ parent: admin, sessionContextRepo: repo });
    await expect(future.resolve()).rejects.toThrow(/not directly resolvable/);

    const result = await future.get().resolve();
    expect(result.unwrap().tenantDescription).toBe('A retailer.');
    expect(result.unwrap().user.language).toBe('it');
    expect(result.unwrap().businessAgents).toEqual([{ name: 'Support', project: 'Shop', address: '@support', description: 'Answers questions about orders.' }]);
  });
});
