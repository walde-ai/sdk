import { describe, expect, it, vi } from 'vitest';

import { WaldeSystemError, WaldeValidationError } from '@/sdk/domain/errors';
import type { ApiClient } from '@/sdk/infra/adapters/api-client';
import { HttpSiteTaskErrorRepository } from '@/sdk/infra/adapters/repositories/http-site-task-error-repo';

const RECORD = {
  siteId: 'site-1',
  errorId: 'a/b+c=',
  taskName: 'checkout-api',
  taskKind: 'api',
  outcome: 'failed' as const,
  occurredAt: '2026-12-16T11:59:59.000Z',
  errorName: 'Error',
  errorMessage: 'boom',
  errorStack: 'Error: boom',
  reason: '',
  durationMs: 214,
};

function clientAnswering(answer: () => unknown): ApiClient {
  return { post: vi.fn(async () => answer()) } as unknown as ApiClient;
}

describe('HttpSiteTaskErrorRepository', () => {
  it('posts the id in the body to the site route and strips apiVersion', async () => {
    const apiClient = clientAnswering(() => ({ apiVersion: '2026-12-16', ...RECORD }));

    const found = await new HttpSiteTaskErrorRepository(apiClient).find({ siteId: 'site/1', errorId: 'a/b+c=' });

    expect(apiClient.post).toHaveBeenCalledWith('/v1/sites/site%2F1/task-errors/find', { errorId: 'a/b+c=' });
    expect(found.isSome() && found.value).toEqual(RECORD);
  });

  it('answers none() for the task-error/not-found refusal', async () => {
    const apiClient = clientAnswering(() => {
      throw new WaldeValidationError("task-error/not-found: No task failure of site 'site-1' carries error id 'x' in the last 30 days.", { statusCode: 404 });
    });

    const found = await new HttpSiteTaskErrorRepository(apiClient).find({ siteId: 'site-1', errorId: 'x' });

    expect(found.isNone()).toBe(true);
  });

  it('throws every other refusal, the incomplete search and the unknown site included', async () => {
    for (const error of [
      new WaldeValidationError('task-error/search-incomplete: stopped', { statusCode: 404 }),
      new WaldeValidationError("site/not-found: Site 'site-1' not found", { statusCode: 404 }),
      new WaldeSystemError('Internal error'),
    ]) {
      const repo = new HttpSiteTaskErrorRepository(clientAnswering(() => { throw error; }));
      await expect(repo.find({ siteId: 'site-1', errorId: 'x' })).rejects.toBe(error);
    }
  });
});
