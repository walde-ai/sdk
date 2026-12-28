import { describe, expect, it, vi } from 'vitest';

import { HttpGitHubRepository, GITHUB_UNSUPPORTED_MESSAGE } from '@/sdk/infra/adapters/repositories/http-github-repo';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import type { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';
import {
  WALDE_GITHUB_ERROR_REASONS,
  WaldeAuthenticationError,
  WaldeConfigurationError,
  WaldeGithubError,
  WaldeNetworkError,
  WaldeSystemError,
  WaldeValidationError,
} from '@/sdk/domain/errors';

/**
 * The HTTP GitHub repository (spec issues/2026-12-18-github-integration,
 * spec-02): one authenticated request per operation, the payload member
 * each route names unwrapped; a refusal's `metadata.error`
 * (`github/<reason>: <sentence>`) becomes a `WaldeGithubError` with the
 * reason and the sentence; a platform without the routes becomes a
 * `WaldeConfigurationError`.
 */

const INSTALLATION = { installationId: '58120394', account: 'alessandro-maggio', accountType: 'user', repositorySelection: 'all', projectIds: ['p-8kq2', 'p-9mv4'] };

const CONNECTION = {
  state: 'conflict',
  repository: {
    fullName: 'alessandro-maggio/borvano-confezionature',
    url: 'https://github.com/alessandro-maggio/borvano-confezionature',
    private: true,
  },
  branch: 'walde',
  lastSync: { changeId: '9f3c2a1e5b7d', title: 'Add pricing page hero', direction: 'to-github', at: '2026-12-18T10:42:07.000Z' },
  conflict: { pullRequestUrl: 'https://github.com/alessandro-maggio/borvano-confezionature/pull/3' },
  installationId: '58120394',
};

type Method = 'get' | 'post' | 'put' | 'delete';

function makeRepo(reply: unknown = {}): { repo: HttpGitHubRepository; http: Record<Method, ReturnType<typeof vi.fn>> } {
  const answer = (): ReturnType<typeof vi.fn> => vi.fn().mockResolvedValue({ payload: reply, metadata: {} });
  const http = { get: answer(), post: answer(), put: answer(), delete: answer() };
  return { repo: new HttpGitHubRepository(new ApiClient(http as unknown as AdminHttpClient)), http };
}

/** A repository whose every request rejects as the admin HTTP client does on a non-2xx answer. */
function refusingRepo(error: unknown): HttpGitHubRepository {
  const reject = vi.fn().mockRejectedValue(error);
  return new HttpGitHubRepository(new ApiClient({ get: reject, post: reject, put: reject, delete: reject } as unknown as AdminHttpClient));
}

function refusal(statusCode: number, message: string): Error {
  const details = { statusCode, statusMessage: 'x', url: 'https://api/v1/github', response: { payload: {}, metadata: { error: message } } };
  if (statusCode === 403) return new WaldeAuthenticationError(message, details);
  if (statusCode >= 500) return new WaldeSystemError(message, undefined, details);
  return new WaldeValidationError(message, details);
}

describe('HttpGitHubRepository', () => {
  it('reads the install and authorize URLs with returnTo in the query string', async () => {
    const { repo, http } = makeRepo({ url: 'https://github.com/apps/walde/installations/new?state=abc' });
    expect(await repo.getInstallUrl({ returnTo: '/project/p-1/settings/github' }))
      .toBe('https://github.com/apps/walde/installations/new?state=abc');
    expect(http.get.mock.calls[0]?.[0]).toBe('/v1/github/install-url?returnTo=%2Fproject%2Fp-1%2Fsettings%2Fgithub');
    await repo.getAuthorizeUrl({ returnTo: 'cli' });
    expect(http.get.mock.calls[1]?.[0]).toBe('/v1/github/authorize-url?returnTo=cli');
  });

  it('completes an authorization with POST /v1/github/authorizations, nulls included', async () => {
    const completion = { returnTo: 'cli', installation: INSTALLATION, requestedAccount: null, requested: false };
    const { repo, http } = makeRepo(completion);
    const input = { code: '0f9b3c', state: 'eyJ0bnQiOi', installationId: '58120394', setupAction: 'install' as const };
    expect(await repo.completeAuthorization(input)).toEqual(completion);
    expect(http.post.mock.calls[0]?.slice(0, 2)).toEqual(['/v1/github/authorizations', input]);

    const request = { returnTo: '/p', installation: null, requestedAccount: null, requested: true };
    const pending = makeRepo(request);
    const asked = { code: 'c', state: 's', installationId: null, setupAction: 'request' as const };
    expect(await pending.repo.completeAuthorization(asked)).toEqual(request);
    expect(pending.http.post.mock.calls[0]?.[1]).toEqual(asked);
  });

  it('reads the authorization, null when there is none', async () => {
    const live = makeRepo({ authorization: { login: 'alessandro-maggio', expiresAt: '2026-12-18T18:42:07.000Z' } });
    expect(await live.repo.getAuthorization()).toEqual({ login: 'alessandro-maggio', expiresAt: '2026-12-18T18:42:07.000Z' });
    expect(live.http.get.mock.calls[0]?.[0]).toBe('/v1/github/authorization');
    expect(await makeRepo({ authorization: null }).repo.getAuthorization()).toBeNull();
  });

  it('lists the installations and an installation\'s repositories with the query encoded', async () => {
    const installations = makeRepo({ installations: [INSTALLATION] });
    expect(await installations.repo.listInstallations()).toEqual([INSTALLATION]);
    expect(installations.http.get.mock.calls[0]?.[0]).toBe('/v1/github/installations');

    const repositories = makeRepo({ repositories: [{ fullName: 'borvano/site', private: true, defaultBranch: 'main' }] });
    expect(await repositories.repo.listRepositories({ installationId: '58120394', query: 'bon site' }))
      .toEqual([{ fullName: 'borvano/site', private: true, defaultBranch: 'main' }]);
    expect(repositories.http.get.mock.calls[0]?.[0]).toBe('/v1/github/installations/58120394/repositories?query=bon%20site');
  });

  it('reads a project\'s connection, null when it is not connected, keeping only the documented members', async () => {
    const connected = makeRepo({ connection: { ...CONNECTION, runningSyncId: 'internal' } });
    expect(await connected.repo.getConnection({ projectId: 'p-8kq2' })).toEqual(CONNECTION);
    expect(connected.http.get.mock.calls[0]?.[0]).toBe('/v1/projects/p-8kq2/github');
    expect(await makeRepo({ connection: null }).repo.getConnection({ projectId: 'p-8kq2' })).toBeNull();
  });

  it('connects with PUT, starts a sync or a replace with POST, and disconnects with DELETE', async () => {
    const { repo, http } = makeRepo({ connection: CONNECTION });
    const connect = { installationId: '58120394', repository: { create: { name: 'borvano-confezionature', private: true } }, branch: 'walde' };
    expect(await repo.connect({ projectId: 'p-8kq2', connect })).toEqual(CONNECTION);
    expect(http.put.mock.calls[0]?.slice(0, 2)).toEqual(['/v1/projects/p-8kq2/github', connect]);

    await repo.startSync({ projectId: 'p-8kq2', mode: 'sync' });
    await repo.startSync({ projectId: 'p-8kq2', mode: 'replace' });
    expect(http.post.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['/v1/projects/p-8kq2/github/syncs', { mode: 'sync' }],
      ['/v1/projects/p-8kq2/github/syncs', { mode: 'replace' }],
    ]);

    // The API answers 204 with no body, which the HTTP client resolves as null.
    const empty = makeRepo(undefined);
    empty.http.delete.mockResolvedValue(null);
    await expect(empty.repo.disconnect({ projectId: 'p 1' })).resolves.toBeUndefined();
    expect(empty.http.delete.mock.calls[0]?.[0]).toBe('/v1/projects/p%201/github');
  });

  it('splits metadata.error into the reason and the sentence', async () => {
    const caught = await refusingRepo(refusal(409, 'github/branch-exists: This branch already exists.'))
      .connect({ projectId: 'p', connect: { installationId: '1', repository: { existing: 'borvano/site' }, branch: 'website' } })
      .catch((error: unknown) => error);
    expect(caught).toBeInstanceOf(WaldeGithubError);
    expect(caught).toMatchObject({ reason: 'branch-exists', message: 'This branch already exists.' });
    expect((caught as WaldeGithubError).details).toMatchObject({ statusCode: 409, code: 'github/branch-exists', reason: 'branch-exists' });
  });

  it('maps every listed reason, whatever the status, and keeps the whole text when there is no sentence', async () => {
    for (const reason of WALDE_GITHUB_ERROR_REASONS) {
      const caught = await refusingRepo(refusal(reason === 'not-configured' ? 503 : 403, `github/${reason}: Refused.`))
        .listInstallations().catch((error: unknown) => error);
      expect(caught).toMatchObject({ reason, message: 'Refused.' });
    }
    const bare = await refusingRepo(refusal(404, 'github/not-connected')).getConnection({ projectId: 'p' }).catch((error: unknown) => error);
    expect(bare).toMatchObject({ reason: 'not-connected', message: 'github/not-connected' });
  });

  it('answers a configuration error when the platform has no GitHub routes', async () => {
    const notFound = new WaldeValidationError('Request failed with status 404', { statusCode: 404, response: { message: 'Not Found' } });
    const missingToken = new WaldeAuthenticationError('Missing Authentication Token', { statusCode: 403, response: { message: 'Missing Authentication Token' } });
    for (const error of [notFound, missingToken]) {
      const caught = await refusingRepo(error).getInstallUrl({ returnTo: 'cli' }).catch((thrown: unknown) => thrown);
      expect(caught).toBeInstanceOf(WaldeConfigurationError);
      expect((caught as Error).message).toBe(GITHUB_UNSUPPORTED_MESSAGE);
    }
  });

  it('lets an unknown code, a code of another area, and a transport failure through untouched', async () => {
    const unknown = refusal(409, 'github/something-new: Later.');
    expect(await refusingRepo(unknown).listInstallations().catch((error: unknown) => error)).toBe(unknown);
    const other = refusal(403, 'Forbidden: home.github.manage');
    expect(await refusingRepo(other).listInstallations().catch((error: unknown) => error)).toBe(other);
    const network = new WaldeNetworkError('socket hang up');
    expect(await refusingRepo(network).listInstallations().catch((error: unknown) => error)).toBe(network);
  });
});
