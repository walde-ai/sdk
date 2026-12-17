import { describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError, WaldeValidationError } from '@/sdk/domain/errors';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import { HttpProjectDeploymentsRepository } from '@/sdk/infra/adapters/repositories/http-project-deployments-repo';

function backend(answer: unknown | Error): BackendCommunication {
  const call = vi.fn(async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return { get: call as BackendCommunication['get'], post: call as BackendCommunication['post'], put: vi.fn(), delete: vi.fn() };
}

const MISSING_ROUTE = new WaldeValidationError('Request failed with status 404', {
  statusCode: 404, statusMessage: 'Not Found', response: { message: 'Not Found' }, url: 'u',
});
const ENVELOPED_404 = new WaldeValidationError('deploy/change-not-found: no recorded change matches c0d4', {
  statusCode: 404, statusMessage: 'Not Found', response: { payload: {}, metadata: { error: 'deploy/change-not-found: no recorded change matches c0d4' } }, url: 'u',
});

describe('HttpProjectDeploymentsRepository', () => {
  it('calls each route with its path, query and body', async () => {
    const api = backend({ deployment: { deploymentId: 'd' }, change: { changeId: 'c' } });
    const repo = new HttpProjectDeploymentsRepository(api);
    await repo.listChanges({ projectId: 'p 1', limit: 20 });
    await repo.listChanges({ projectId: 'p1', limit: 5, before: 'abcd' });
    expect(await repo.getChange({ projectId: 'p1', changeId: 'c0d4' })).toEqual({ changeId: 'c' });
    expect(await repo.startDeployment({ projectId: 'p1', stageName: 'prod', changeId: 'c0d4' })).toEqual({ deploymentId: 'd' });
    await repo.listDeployments({ projectId: 'p1', stageName: 'prod', limit: 20, before: '01KC' });
    await repo.getDeployment({ projectId: 'p1', stageName: 'prod', deploymentId: '01KC' });
    await repo.getLiveDeployment({ projectId: 'p1', stageName: 'prod' });
    expect(vi.mocked(api.get).mock.calls.map((call) => call[0])).toEqual([
      '/v1/projects/p%201/changes?limit=20',
      '/v1/projects/p1/changes?limit=5&before=abcd',
      '/v1/projects/p1/changes/c0d4',
      '/v1/projects/p1/stages/prod/deployments',
      '/v1/projects/p1/stages/prod/deployments?limit=20&before=01KC',
      '/v1/projects/p1/stages/prod/deployments/01KC',
      '/v1/projects/p1/stages/prod/live',
    ]);
    expect(vi.mocked(api.post).mock.calls[3]?.[1]).toEqual({ changeId: 'c0d4' });
  });

  it('answers a configuration error on a platform without the routes', async () => {
    const repo = new HttpProjectDeploymentsRepository(backend(MISSING_ROUTE));
    await expect(repo.listChanges({ projectId: 'p1', limit: 20 })).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(repo.getLiveDeployment({ projectId: 'p1', stageName: 'prod' })).rejects.toThrow('This platform version has no deploy history.');
  });

  it('lets an enveloped error through with the platform message', async () => {
    const repo = new HttpProjectDeploymentsRepository(backend(ENVELOPED_404));
    await expect(repo.getChange({ projectId: 'p1', changeId: 'c0d4' })).rejects.toBe(ENVELOPED_404);
  });
});
