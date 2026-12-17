import { describe, expect, it, vi } from 'vitest';

import { WaldeError, WaldeValidationError } from '@/sdk/domain/errors';
import { ReadCloudDeployStatus } from '@/sdk/domain/interactors/cloud/read-cloud-deploy-status';
import type { CloudApiDeploysRepository } from '@/sdk/domain/ports/out/cloud-api-deploys-repository';

function repo(status: CloudApiDeploysRepository['status']): CloudApiDeploysRepository {
  return { list: vi.fn(), status: vi.fn(status) };
}

describe('ReadCloudDeployStatus', () => {
  it('answers the status, unconfirmed included', async () => {
    const deploys = repo(async ({ deployId }) => ({ deployId, state: 'unconfirmed' }));
    const result = await new ReadCloudDeployStatus(deploys).execute({ siteId: 'site-1', deployId: 'site-1-deploy-1' });
    expect(result.unwrap()).toEqual({ deployId: 'site-1-deploy-1', state: 'unconfirmed' });
    expect(deploys.status).toHaveBeenCalledWith({ siteId: 'site-1', deployId: 'site-1-deploy-1' });
  });

  it('passes the server message through on the error side, and wraps other failures', async () => {
    const notFound = new WaldeValidationError('Cloud code deploy not found');
    expect((await new ReadCloudDeployStatus(repo(async () => { throw notFound; })).execute({ siteId: 's', deployId: 'd' })).unwrapErr()).toBe(notFound);
    expect((await new ReadCloudDeployStatus(repo(async () => { throw 'boom'; })).execute({ siteId: 's', deployId: 'd' })).unwrapErr()).toBeInstanceOf(WaldeError);
  });
});
