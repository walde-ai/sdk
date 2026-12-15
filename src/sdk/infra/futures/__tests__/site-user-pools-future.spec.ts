import { describe, expect, it, vi } from 'vitest';

import type { SiteUserPool } from '@/sdk/domain/entities/site-user-pool';
import { WaldeUserError } from '@/sdk/domain/errors';
import type { SiteRepository } from '@/sdk/domain/ports/out/site-repository';
import { SiteFuture } from '../site-future';

describe('SiteFuture.userPools()', () => {
  const samplePools: SiteUserPool[] = [
    {
      name: 'users',
      default: true,
      selfSignUp: false,
      groups: [{ name: 'admin', terminationProtection: true }],
      attributes: [{ name: 'plan', type: 'string', required: false }],
      passwordPolicy: {
        minimumLength: 8,
        requireUppercase: true,
        requireLowercase: true,
        requireNumbers: true,
        requireSymbols: false,
      },
      mfa: 'off',
      terminationProtection: true,
      region: 'eu-central-1',
      userPoolId: 'eu-central-1_abc',
      clientId: 'client123',
      createdAt: '2026-12-13T00:00:00.000Z',
      updatedAt: '2026-12-13T00:00:00.000Z',
    },
  ];

  it('lists deployed site user pools via SiteRepository.listUserPools', async () => {
    const sitesRepo = {
      listUserPools: vi.fn(async () => samplePools),
    } as unknown as SiteRepository;
    const siteFuture = new SiteFuture({
      parent: {} as never,
      sitesRepo,
      siteId: 'site-1',
    });

    const result = await siteFuture.userPools().resolve();
    expect(result.isOk()).toBe(true);
    expect(result.unwrap()).toEqual(samplePools);
    expect(sitesRepo.listUserPools).toHaveBeenCalledWith('site-1');
  });

  it('surfaces WaldeError from the repository', async () => {
    const sitesRepo = {
      listUserPools: vi.fn(async () => {
        throw new WaldeUserError('Site not found', 404);
      }),
    } as unknown as SiteRepository;
    const siteFuture = new SiteFuture({
      parent: {} as never,
      sitesRepo,
      siteId: 'site-missing',
    });

    const result = await siteFuture.userPools().resolve();
    expect(result.isErr()).toBe(true);
    expect(result.unwrapErr()).toBeInstanceOf(WaldeUserError);
  });
});
