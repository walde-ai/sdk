import { describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError, WaldeValidationError } from '@/sdk/domain/errors';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import { HttpCloudApiDeploysRepository } from '@/sdk/infra/adapters/repositories/http-cloud-api-deploys-repo';

function backend(get: (path: string) => Promise<unknown>): BackendCommunication {
  return { get: vi.fn(get) as BackendCommunication['get'], post: vi.fn(), put: vi.fn(), delete: vi.fn() };
}

const LOCAL_MISSING_ROUTE = new WaldeValidationError('Request failed with status 404', {
  statusCode: 404,
  statusMessage: 'Not Found',
  response: { error: 'Not Found' },
  url: 'http://localhost:3000/v1/sites/site-1/cloud-api-deploys',
});

describe('HttpCloudApiDeploysRepository', () => {
  it('lists through the list route and maps each row', async () => {
    const api = backend(async () => ({
      deploys: [
        { deployId: 'site-1-deploy-2', state: 'pending', requestedAt: '2026-12-16T10:04:03.900Z' },
        {
          deployId: 'site-1-deploy-1', state: 'refused', requestedAt: '2026-12-16T09:41:03.412Z', finishedAt: '2026-12-16T09:41:06.020Z',
          stage: 'plan', reason: 'store/protected-removal', message: 'm', storeName: 'notes',
        },
      ],
    }));
    const rows = await new HttpCloudApiDeploysRepository(api).list({ siteId: 'site 1', limit: 3 });
    expect(api.get).toHaveBeenCalledWith('/v1/sites/site%201/cloud-api-deploys?limit=3');
    expect(rows).toEqual([
      { deployId: 'site-1-deploy-2', state: 'pending', requestedAt: '2026-12-16T10:04:03.900Z' },
      {
        deployId: 'site-1-deploy-1', state: 'refused', requestedAt: '2026-12-16T09:41:03.412Z', finishedAt: '2026-12-16T09:41:06.020Z',
        stage: 'plan', reason: 'store/protected-removal', message: 'm', storeName: 'notes',
      },
    ]);
  });

  it('answers a configuration error on a platform without the list route', async () => {
    const list = new HttpCloudApiDeploysRepository(backend(async () => { throw LOCAL_MISSING_ROUTE; })).list({ siteId: 'site-1', limit: 10 });
    await expect(list).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(list).rejects.toThrow('This platform version cannot list the deploys of a site.');
  });

  it('propagates an enveloped error of a Walde handler', async () => {
    const notFound = new WaldeValidationError("Site 'x' not found", {
      statusCode: 404, statusMessage: 'Not Found', response: { payload: {}, metadata: { error: "Site 'x' not found" } }, url: 'u',
    });
    await expect(new HttpCloudApiDeploysRepository(backend(async () => { throw notFound; })).list({ siteId: 'x', limit: 10 })).rejects.toBe(notFound);
  });

  it('reads one status through the push\'s status read, unconfirmed without the route', async () => {
    const api = backend(async () => ({ deploy: { deployId: 'site-1-deploy-1', state: 'pending', requestedAt: '2026-12-16T10:04:03.900Z' } }));
    await expect(new HttpCloudApiDeploysRepository(api).status({ siteId: 'site-1', deployId: 'site-1-deploy-1' })).resolves.toEqual({
      deployId: 'site-1-deploy-1', state: 'pending', requestedAt: '2026-12-16T10:04:03.900Z',
    });
    expect(api.get).toHaveBeenCalledWith('/v1/sites/site-1/cloud-api-deploys/site-1-deploy-1');
    await expect(new HttpCloudApiDeploysRepository(backend(async () => { throw LOCAL_MISSING_ROUTE; })).status({ siteId: 'site-1', deployId: 'site-1-deploy-1' }))
      .resolves.toEqual({ deployId: 'site-1-deploy-1', state: 'unconfirmed' });
  });
});
