import { describe, expect, it, vi } from 'vitest';

import { none, some } from '@/std';
import type { SiteEnvironment } from '@/sdk/domain/entities/site-environment';
import { WaldeUsageError } from '@/sdk/domain/errors';
import type { SiteEnvironmentRepository } from '@/sdk/domain/ports/out/site-environment-repository';
import { HttpSiteEnvironmentRepository } from '@/sdk/infra/adapters/repositories/http-site-environment-repo';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import { SiteEnvironmentFuture } from '@/sdk/infra/futures/site-environment-future';

function makeEnv(state: 'PENDING' | 'APPLIED' | 'FAILED' = 'APPLIED', error = ''): SiteEnvironment {
  return {
    siteId: 'site-1',
    entries: [
      {
        name: 'API_BASE_URL',
        kind: 'variable',
        required: true,
        usedBy: ['track-order'],
        configured: true,
        value: some('https://api.example.com'),
        updatedAt: '2026-12-12T10:00:00.000Z',
      },
      {
        name: 'STRIPE_KEY',
        kind: 'secret',
        required: true,
        usedBy: ['checkout'],
        configured: true,
        updatedAt: '2026-12-12T10:00:00.000Z',
      },
    ],
    propagation: {
      state,
      revision: 2,
      appliedRevision: state === 'APPLIED' ? 2 : 1,
      error,
    },
    size: { bytes: 512, limit: 4000 },
  };
}

describe('SiteEnvironmentFuture chain', () => {
  it('refuses direct resolve on navigation futures and delegates all operations', async () => {
    const envDoc = makeEnv('APPLIED');
    const repo: SiteEnvironmentRepository = {
      get: vi.fn(async () => envDoc),
      setValue: vi.fn(async () => makeEnv('PENDING')),
      deleteValue: vi.fn(async () => makeEnv('PENDING')),
      propagate: vi.fn(async () => makeEnv('PENDING')),
      rotateKey: vi.fn(async () => makeEnv('PENDING')),
    };

    const future = new SiteEnvironmentFuture({ siteEnvironmentRepo: repo, siteId: 'site-1' });
    await expect(future.resolve()).rejects.toThrow(WaldeUsageError);
    await expect(future.variable('API_BASE_URL').resolve()).rejects.toThrow(WaldeUsageError);
    await expect(future.secret('STRIPE_KEY').resolve()).rejects.toThrow(WaldeUsageError);

    const got = await future.get().resolve();
    expect(got.isOk()).toBe(true);
    expect(got.unwrap()).toEqual(envDoc);

    const gotVar = await future.variable('API_BASE_URL').get().resolve();
    expect(gotVar.isOk()).toBe(true);
    expect(gotVar.unwrap().value).toEqual(some('https://api.example.com'));

    const gotSec = await future.secret('STRIPE_KEY').get().resolve();
    expect(gotSec.isOk()).toBe(true);
    expect(gotSec.unwrap().kind).toBe('secret');

    await future.variable('API_BASE_URL').set({ value: 'https://new.example.com' }).resolve();
    expect(repo.setValue).toHaveBeenCalledWith({
      siteId: 'site-1',
      kind: 'variable',
      name: 'API_BASE_URL',
      value: 'https://new.example.com',
    });

    await future.secret('STRIPE_KEY').delete().resolve();
    expect(repo.deleteValue).toHaveBeenCalledWith({
      siteId: 'site-1',
      kind: 'secret',
      name: 'STRIPE_KEY',
    });

    await future.propagate().resolve();
    expect(repo.propagate).toHaveBeenCalledWith('site-1');

    await future.rotateKey().resolve();
    expect(repo.rotateKey).toHaveBeenCalledWith('site-1');
  });

  it('ready() polls until APPLIED, fails on FAILED, and reports timeout', async () => {
    let calls = 0;
    const repo: SiteEnvironmentRepository = {
      get: vi.fn(async () => {
        calls += 1;
        return calls < 2 ? makeEnv('PENDING') : makeEnv('APPLIED');
      }),
      setValue: vi.fn(),
      deleteValue: vi.fn(),
      propagate: vi.fn(),
      rotateKey: vi.fn(),
    };

    const future = new SiteEnvironmentFuture({ siteEnvironmentRepo: repo, siteId: 'site-1' });
    const applied = await future.ready({ timeoutMs: 2000, pollIntervalMs: 10 }).resolve();
    expect(applied.isOk()).toBe(true);
    expect(calls).toBe(2);

    const failedRepo: SiteEnvironmentRepository = {
      ...repo,
      get: vi.fn(async () => makeEnv('FAILED', 'Lambda update failed')),
    };
    const failedFuture = new SiteEnvironmentFuture({ siteEnvironmentRepo: failedRepo, siteId: 'site-1' });
    const failed = await failedFuture.ready({ timeoutMs: 2000, pollIntervalMs: 10 }).resolve();
    expect(failed.isErr()).toBe(true);
    expect(failed.error).toBe('Lambda update failed');

    const pendingRepo: SiteEnvironmentRepository = {
      ...repo,
      get: vi.fn(async () => makeEnv('PENDING')),
    };
    const pendingFuture = new SiteEnvironmentFuture({ siteEnvironmentRepo: pendingRepo, siteId: 'site-1' });
    const timedOut = await pendingFuture.ready({ timeoutMs: 30, pollIntervalMs: 10 }).resolve();
    expect(timedOut.isErr()).toBe(true);
    expect(timedOut.error).toContain('Timed out');
  });
});

describe('HttpSiteEnvironmentRepository', () => {
  it('calls the five REST routes and maps Option values cleanly', async () => {
    const wire = {
      siteId: 'site-1',
      entries: [
        {
          name: 'API_URL',
          kind: 'variable',
          required: true,
          usedBy: ['a'],
          configured: true,
          value: 'https://a.test',
          updatedAt: '2026-12-12T00:00:00.000Z',
        },
        {
          name: 'OPT_VAR',
          kind: 'variable',
          required: false,
          usedBy: ['a'],
          configured: false,
          updatedAt: '',
        },
        {
          name: 'API_SECRET',
          kind: 'secret',
          required: true,
          usedBy: ['a'],
          configured: true,
          updatedAt: '2026-12-12T00:00:00.000Z',
        },
      ],
      propagation: { state: 'APPLIED', revision: 1, appliedRevision: 1, error: '' },
      size: { bytes: 300, limit: 4000 },
    };

    const apiClient = {
      get: vi.fn(async () => wire),
      post: vi.fn(async () => wire),
      delete: vi.fn(async () => wire),
    } as unknown as ApiClient;

    const repo = new HttpSiteEnvironmentRepository(apiClient);
    const loaded = await repo.get('site-1');
    expect(apiClient.get).toHaveBeenCalledWith('/v1/sites/site-1/environment');
    expect(loaded.entries[0]).toMatchObject({ kind: 'variable', value: some('https://a.test') });
    expect(loaded.entries[1]).toMatchObject({ kind: 'variable', value: none() });
    expect('value' in loaded.entries[2]).toBe(false);

    await repo.setValue({ siteId: 'site-1', kind: 'secret', name: 'API_SECRET', value: 'shh' });
    expect(apiClient.post).toHaveBeenCalledWith('/v1/sites/site-1/environment/secrets/API_SECRET', { value: 'shh' });

    await repo.deleteValue({ siteId: 'site-1', kind: 'variable', name: 'API_URL' });
    expect(apiClient.delete).toHaveBeenCalledWith('/v1/sites/site-1/environment/variables/API_URL');

    await repo.propagate('site-1');
    expect(apiClient.post).toHaveBeenCalledWith('/v1/sites/site-1/environment/propagate', {});

    await repo.rotateKey('site-1');
    expect(apiClient.post).toHaveBeenCalledWith('/v1/sites/site-1/environment/rotate-key', {});
  });
});
