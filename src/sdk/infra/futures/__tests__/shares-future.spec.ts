import { describe, it, expect, vi } from 'vitest';

import { SharesFuture } from '../shares-future';
import { ShareRepository } from '@/sdk/domain/ports/out/share-repository';
import type { WaldeAdmin } from '../../futures/walde-admin-future';
import type { Share } from '@/sdk/domain/entities/share';

/**
 * Pins the shares collection future (the shareable-links spec): the
 * three operations mirror the operations endpoint one-to-one, each
 * resolving through the repository and surfacing failures as
 * `Result.err` strings — never mediated, never throwing.
 */

const ADMIN = {} as WaldeAdmin;

function makeShare(overrides: Partial<Share> = {}): Share {
  return {
    slug: 'k3v9x2mqtz8b',
    url: 'https://hub.walde.ai/s/k3v9x2mqtz8b',
    resourceType: 'estimate',
    resourceId: 'est-4f2c',
    createdBy: { name: 'Test User', userId: 'u-1', authorType: 'user' },
    createdAt: '2026-10-24T00:00:00.000Z',
    expiresAt: '2027-10-24T00:00:00.000Z',
    ...overrides,
  };
}

describe('SharesFuture', () => {
  it('create resolves to { share, created } through the repository', async () => {
    const shareRepo: ShareRepository = {
      create: vi.fn().mockResolvedValue({ share: makeShare(), created: true }),
      get: vi.fn(),
      revoke: vi.fn(),
    };
    const future = new SharesFuture({ parent: ADMIN, shareRepo });

    const result = await future.create({ resourceType: 'estimate', resourceId: 'est-4f2c' }).resolve();

    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.created).toBe(true);
      expect(result.value.share.url).toBe('https://hub.walde.ai/s/k3v9x2mqtz8b');
    }
    expect(shareRepo.create).toHaveBeenCalledWith({ resourceType: 'estimate', resourceId: 'est-4f2c' });
  });

  it('threads the agent caller declared author through to the create repository call', async () => {
    const shareRepo: ShareRepository = {
      create: vi.fn().mockResolvedValue({
        share: makeShare({ createdBy: { name: 'Coder', userId: '', authorType: 'agent' } }),
        created: true,
      }),
      get: vi.fn(),
      revoke: vi.fn(),
    };
    const future = new SharesFuture({ parent: ADMIN, shareRepo });

    const result = await future
      .create({ resourceType: 'estimate', resourceId: 'est-4f2c', author: { name: 'Coder' } })
      .resolve();

    expect(result.isOk()).toBe(true);
    expect(shareRepo.create).toHaveBeenCalledWith({
      resourceType: 'estimate',
      resourceId: 'est-4f2c',
      author: { name: 'Coder' },
    });
  });

  it('get resolves to the live share', async () => {
    const shareRepo: ShareRepository = {
      create: vi.fn(),
      get: vi.fn().mockResolvedValue(makeShare({ slug: 'aaaaaaaaaaaa' })),
      revoke: vi.fn(),
    };
    const future = new SharesFuture({ parent: ADMIN, shareRepo });

    const result = await future.get({ resourceType: 'estimate', resourceId: 'est-4f2c' }).resolve();

    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.slug).toBe('aaaaaaaaaaaa');
    }
  });

  it('revoke resolves to the revoked slug', async () => {
    const shareRepo: ShareRepository = {
      create: vi.fn(),
      get: vi.fn(),
      revoke: vi.fn().mockResolvedValue({ slug: 'k3v9x2mqtz8b' }),
    };
    const future = new SharesFuture({ parent: ADMIN, shareRepo });

    const result = await future.revoke({ resourceType: 'estimate', resourceId: 'est-4f2c' }).resolve();

    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.slug).toBe('k3v9x2mqtz8b');
    }
  });

  it('surfaces repository failures as err strings, never throwing', async () => {
    const shareRepo: ShareRepository = {
      create: vi.fn().mockRejectedValue(new Error('No share exists for this estimate')),
      get: vi.fn().mockRejectedValue(new Error('No share exists for this estimate')),
      revoke: vi.fn().mockRejectedValue(new Error('No share exists for this estimate')),
    };
    const future = new SharesFuture({ parent: ADMIN, shareRepo });

    const created = await future.create({ resourceType: 'estimate', resourceId: 'est-4f2c' }).resolve();
    expect(created.isErr()).toBe(true);
    if (created.isErr()) {
      expect(created.error).toMatch(/No share exists/);
    }

    const got = await future.get({ resourceType: 'estimate', resourceId: 'est-4f2c' }).resolve();
    expect(got.isErr()).toBe(true);

    const revoked = await future.revoke({ resourceType: 'estimate', resourceId: 'est-4f2c' }).resolve();
    expect(revoked.isErr()).toBe(true);
  });
});
