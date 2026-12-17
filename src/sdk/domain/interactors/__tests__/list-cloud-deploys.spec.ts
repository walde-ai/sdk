import { describe, expect, it, vi } from 'vitest';

import type { CloudDeploySummary } from '@/sdk/domain/entities/cloud-deploy-status';
import { WaldeConfigurationError, WaldeError, WaldeValidationError } from '@/sdk/domain/errors';
import { ListCloudDeploys } from '@/sdk/domain/interactors/cloud/list-cloud-deploys';
import type { CloudApiDeploysRepository } from '@/sdk/domain/ports/out/cloud-api-deploys-repository';

function repo(list: CloudApiDeploysRepository['list']): CloudApiDeploysRepository {
  return { list: vi.fn(list), status: vi.fn() };
}

describe('ListCloudDeploys', () => {
  it('answers the repository rows', async () => {
    const rows: CloudDeploySummary[] = [{ deployId: 'site-1-deploy-2', state: 'pending', requestedAt: '2026-12-16T10:04:03.900Z' }];
    const deploys = repo(async () => rows);
    const result = await new ListCloudDeploys(deploys).execute({ siteId: 'site-1', limit: 3 });
    expect(result.unwrap()).toEqual(rows);
    expect(deploys.list).toHaveBeenCalledWith({ siteId: 'site-1', limit: 3 });
  });

  it('passes a WaldeError through on the error side', async () => {
    for (const error of [new WaldeValidationError("Site 'x' not found"), new WaldeConfigurationError('This platform version cannot list the deploys of a site.')]) {
      const result = await new ListCloudDeploys(repo(async () => { throw error; })).execute({ siteId: 'x', limit: 10 });
      expect(result.isErr()).toBe(true);
      expect(result.unwrapErr()).toBe(error);
    }
  });

  it('wraps any other failure into a WaldeError', async () => {
    const result = await new ListCloudDeploys(repo(async () => { throw new Error('boom'); })).execute({ siteId: 'x', limit: 10 });
    expect(result.unwrapErr()).toBeInstanceOf(WaldeError);
  });
});
