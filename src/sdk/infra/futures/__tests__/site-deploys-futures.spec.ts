import { describe, expect, it, vi } from 'vitest';

import type { CloudDeploySummary } from '@/sdk/domain/entities/cloud-deploy-status';
import { WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import type { CloudApiDeploysRepository } from '@/sdk/domain/ports/out/cloud-api-deploys-repository';
import { SiteDeploysFuture } from '@/sdk/infra/futures/site-deploys-future';
import { SiteDeployFuture } from '@/sdk/infra/futures/site-deploy-future';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { WaldeAdminBrowser, type WaldeAdminBrowserConfig } from '@/sdk/infra/futures/walde-admin-browser';

const ROW: CloudDeploySummary = {
  deployId: 'site-1-deploy-1797374461832',
  state: 'refused',
  requestedAt: '2026-12-16T09:41:03.412Z',
  finishedAt: '2026-12-16T09:41:06.020Z',
  stage: 'plan',
  reason: 'store/protected-removal',
  message: 'm',
  storeName: 'notes',
};

function makeRepo(): CloudApiDeploysRepository {
  return {
    list: vi.fn(async () => [ROW]),
    status: vi.fn(async () => ROW),
  };
}

describe('Site deploys admin futures', () => {
  it('navigation futures refuse direct resolution with WaldeUsageError', async () => {
    const repo = makeRepo();
    await expect(new SiteDeploysFuture({ cloudApiDeploysRepo: repo, siteId: 'site-1' }).resolve()).rejects.toBeInstanceOf(WaldeUsageError);
    await expect(new SiteDeployFuture({ cloudApiDeploysRepo: repo, siteId: 'site-1', deployId: ROW.deployId }).resolve()).rejects.toBeInstanceOf(WaldeUsageError);
  });

  it('list({ limit }) validates the limit when it is called', () => {
    const deploys = new SiteDeploysFuture({ cloudApiDeploysRepo: makeRepo(), siteId: 'site-1' });
    for (const limit of [0, 51, 1.5, -1, Number.NaN, '3' as never, undefined as never]) {
      expect(() => deploys.list({ limit })).toThrow(WaldeValidationError);
    }
    expect(() => deploys.list({ limit: 0 })).toThrow('limit must be an integer from 1 to 50.');
    expect(() => deploys.list({ limit: 1 })).not.toThrow();
    expect(() => deploys.list({ limit: 50 })).not.toThrow();
  });

  it('both chains hang off the site on the node and the browser admin', async () => {
    const repo = makeRepo();
    const nodeAdmin = new WaldeAdmin({ cloudApiDeploysRepo: repo } as ConstructorParameters<typeof WaldeAdmin>[0]);
    const browserAdmin = new WaldeAdminBrowser({ cloudApiDeploysRepo: repo } as unknown as WaldeAdminBrowserConfig);

    for (const admin of [nodeAdmin, browserAdmin]) {
      const listed = await admin.site({ id: 'site-1' }).deploys().list({ limit: 3 }).resolve();
      expect(listed.unwrap()).toEqual([ROW]);
      const status = await admin.site({ id: 'site-1' }).deploy({ deployId: ROW.deployId }).status().resolve();
      expect(status.unwrap()).toEqual(ROW);
    }
    expect(repo.list).toHaveBeenCalledWith({ siteId: 'site-1', limit: 3 });
    expect(repo.status).toHaveBeenCalledWith({ siteId: 'site-1', deployId: ROW.deployId });
  });
});
