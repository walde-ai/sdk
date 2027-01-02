import { describe, expect, it, vi } from 'vitest';

import { WaldeAuthenticationError, WaldeNetworkError, WaldeSystemError, WaldeValidationError } from '@/sdk/domain/errors';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import {
  WriterApiCloudApiDeployStatusRepo,
  isMissingDeployStatusRoute,
} from '@/sdk/infra/adapters/repositories/writer-api-cloud-api-deploy-status-repo';

const INPUT = { siteId: 'site-1', deployId: 'site-1-deploy-1' };

function backendThrowing(error: unknown): BackendCommunication {
  return {
    get: vi.fn(async () => { throw error; }),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  };
}

/** API Gateway's answer for a path no resource of the REST API matches. */
const GATEWAY_MISSING_ROUTE = new WaldeAuthenticationError('Access denied.', {
  statusCode: 403,
  statusMessage: 'Forbidden',
  response: { message: 'Missing Authentication Token' },
  url: 'https://api.walde.test/v1/sites/site-1/cloud-api-deploys/site-1-deploy-1',
});
/** The local server's answer for a route it does not have. */
const LOCAL_MISSING_ROUTE = new WaldeValidationError('Request failed with status 404', {
  statusCode: 404,
  statusMessage: 'Not Found',
  response: { error: 'Not Found', message: 'Route GET /sites/site-1/cloud-api-deploys/site-1-deploy-1 not found' },
  url: 'http://localhost:3000/v1/sites/site-1/cloud-api-deploys/site-1-deploy-1',
});
/** A Walde handler's 404: the site or the deploy id is unknown. */
const HANDLER_NOT_FOUND = new WaldeValidationError('Cloud code deploy not found', {
  statusCode: 404,
  statusMessage: 'Not Found',
  response: { payload: {}, metadata: { error: 'Cloud code deploy not found' } },
  url: 'https://api.walde.test/v1/sites/site-1/cloud-api-deploys/x',
});

describe('WriterApiCloudApiDeployStatusRepo', () => {
  it('maps the task and workflow versions, and leaves them out for a platform that sends none', async () => {
    const read = async (extra: Record<string, unknown>) => await new WriterApiCloudApiDeployStatusRepo({
      get: vi.fn(async () => ({ deploy: { deployId: 'site-1-deploy-1', state: 'completed', requestedAt: '2026-12-16T09:58:03.118Z', ...extra } })),
      post: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
    } as unknown as BackendCommunication).read(INPUT);

    expect(await read({ publishedTaskVersions: ['a@2'], keptTaskVersions: [] })).toMatchObject({ publishedTaskVersions: ['a@2'], keptTaskVersions: [] });
    expect(await read({ publishedWorkflows: ['handle-request@1'] })).toMatchObject({ publishedWorkflows: ['handle-request@1'] });
    const older = await read({});
    expect(older).not.toHaveProperty('publishedWorkflows');
    expect(older).not.toHaveProperty('publishedTaskVersions');
    expect(older).not.toHaveProperty('keptTaskVersions');
  });

  it('maps the deploy wire to the status', async () => {
    const backend: BackendCommunication = {
      get: vi.fn(async () => ({ deploy: { deployId: 'site-1-deploy-1', state: 'refused', stage: 'plan', reason: 'store/protected-removal', message: 'm', storeName: 'notes' } })),
      post: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
    };

    await expect(new WriterApiCloudApiDeployStatusRepo(backend).read(INPUT)).resolves.toEqual({
      deployId: 'site-1-deploy-1', state: 'refused', stage: 'plan', reason: 'store/protected-removal', message: 'm', storeName: 'notes',
    });
    expect(backend.get).toHaveBeenCalledWith('/v1/sites/site-1/cloud-api-deploys/site-1-deploy-1');
  });

  it('maps requestedAt, finishedAt and changes when the platform sends them (#1784)', async () => {
    const changes = {
      tasksDeployed: 4, tasksDeleted: 0, storesCreated: 1, storesUpdated: 0, storesDeleted: 0,
      fileStoresCreated: 2, fileStoresUpdated: 0, fileStoresDeleted: 1,
      connectorsCreated: 1, connectorsUpdated: 2, connectorsDeleted: 3,
      feedsCreated: 1, feedsDeleted: 2, agentsDeployed: 3, agentsDeleted: 1, workflowsPublished: 2, workflowsRetired: 1, caseCategoriesAdded: 4, caseCategoriesRemoved: 3, whatsappTemplatesSubmitted: 2,
      userPoolsCreated: 0, userPoolsUpdated: 1, userPoolsDeleted: 0, authorizersCreated: 0, authorizersUpdated: 1, authorizersDeleted: 0,
    };
    const backend: BackendCommunication = {
      get: vi.fn(async () => ({ deploy: {
        deployId: 'site-1-deploy-1', state: 'completed', requestedAt: '2026-12-16T09:58:03.118Z', finishedAt: '2026-12-16T09:58:21.540Z', changes,
      } })),
      post: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
    };

    await expect(new WriterApiCloudApiDeployStatusRepo(backend).read(INPUT)).resolves.toEqual({
      deployId: 'site-1-deploy-1', state: 'completed', requestedAt: '2026-12-16T09:58:03.118Z', finishedAt: '2026-12-16T09:58:21.540Z', changes,
    });
  });

  it.each([[[]], [['This account can run 6 vCPU at the same time and this project can use 16.']]])(
    'maps the warnings of a completed deploy: %j',
    async (warnings) => {
      const both = { containerWarnings: warnings, agentWarnings: warnings.map((warning) => `${warning} Agent.`), workflowWarnings: warnings.map((warning) => `${warning} Workflow.`) };
      const backend: BackendCommunication = {
        get: vi.fn(async () => ({ deploy: { deployId: 'site-1-deploy-1', state: 'completed', requestedAt: '2026-12-16T09:58:03.118Z', ...both } })),
        post: vi.fn(),
        put: vi.fn(),
        delete: vi.fn(),
      };

      await expect(new WriterApiCloudApiDeployStatusRepo(backend).read(INPUT)).resolves.toMatchObject(both);
    },
  );

  it('reads a count an older platform omits, or sends in another shape, as 0, and a decimal string as its number', async () => {
    const backend: BackendCommunication = {
      get: vi.fn(async () => ({ deploy: {
        deployId: 'site-1-deploy-1', state: 'completed', requestedAt: '2026-12-16T09:58:03.118Z',
        changes: { tasksDeployed: 2, storesCreated: '3', fileStoresCreated: 'two', fileStoresUpdated: -1, fileStoresDeleted: 1.5 },
      } })),
      post: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
    };

    const status = await new WriterApiCloudApiDeployStatusRepo(backend).read(INPUT);

    expect(status.changes).toEqual({
      tasksDeployed: 2, tasksDeleted: 0, storesCreated: 3, storesUpdated: 0, storesDeleted: 0,
      fileStoresCreated: 0, fileStoresUpdated: 0, fileStoresDeleted: 0,
      connectorsCreated: 0, connectorsUpdated: 0, connectorsDeleted: 0,
      feedsCreated: 0, feedsDeleted: 0, agentsDeployed: 0, agentsDeleted: 0, workflowsPublished: 0, workflowsRetired: 0, caseCategoriesAdded: 0, caseCategoriesRemoved: 0, whatsappTemplatesSubmitted: 0,
      userPoolsCreated: 0, userPoolsUpdated: 0, userPoolsDeleted: 0, authorizersCreated: 0, authorizersUpdated: 0, authorizersDeleted: 0,
    });
  });

  it('answers unconfirmed when the platform has no deploy status route (API Gateway or the local server)', async () => {
    for (const error of [GATEWAY_MISSING_ROUTE, LOCAL_MISSING_ROUTE]) {
      await expect(new WriterApiCloudApiDeployStatusRepo(backendThrowing(error)).read(INPUT))
        .resolves.toEqual({ deployId: 'site-1-deploy-1', state: 'unconfirmed' });
    }
  });

  it('propagates a Walde 404, a 5xx, a network failure and an authorizer denial', async () => {
    const serverError = new WaldeSystemError('Server error 502', undefined, { statusCode: 502, response: { message: 'Internal server error' } });
    const networkError = new WaldeNetworkError('fetch failed', new Error('ECONNRESET'));
    const denied = new WaldeAuthenticationError('Access denied.', { statusCode: 403, response: { Message: 'User is not authorized to access this resource' } });
    for (const error of [HANDLER_NOT_FOUND, serverError, networkError, denied]) {
      await expect(new WriterApiCloudApiDeployStatusRepo(backendThrowing(error)).read(INPUT)).rejects.toBe(error);
    }
  });

  it('isMissingDeployStatusRoute needs a status code and no Walde envelope', () => {
    expect(isMissingDeployStatusRoute(new Error('boom'))).toBe(false);
    expect(isMissingDeployStatusRoute(HANDLER_NOT_FOUND)).toBe(false);
    expect(isMissingDeployStatusRoute(GATEWAY_MISSING_ROUTE)).toBe(true);
    expect(isMissingDeployStatusRoute(LOCAL_MISSING_ROUTE)).toBe(true);
  });
});
