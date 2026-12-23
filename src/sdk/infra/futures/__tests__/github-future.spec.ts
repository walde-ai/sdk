import { describe, expect, it, vi } from 'vitest';

import {
  GitHubAuthorizationFuture,
  GitHubFuture,
  GitHubInstallationFuture,
  GitHubInstallationsFuture,
  GitHubRepositoriesFuture,
} from '@/sdk/infra/futures/github-future';
import { ProjectGitHubFuture } from '@/sdk/infra/futures/project-github-future';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { WaldeAdminBrowser, type WaldeAdminBrowserConfig } from '@/sdk/infra/futures/walde-admin-browser';
import { MakeWaldeAdmin } from '@/sdk/make-walde-admin-browser';
import { MockCredentialsProvider } from '@/sdk/dev/mock-credentials-provider';
import type { FetchImplementation } from '@/sdk/infra/adapters/http-request-handler';
import type { GitHubIntegrationRepository } from '@/sdk/domain/ports/out/github-integration-repository';
import type { GitHubConnection, GitHubInstallation } from '@/sdk/domain/entities/github';
import {
  WaldeConfigurationError,
  WaldeGithubError,
  WaldeUnexpectedError,
  WaldeUsageError,
  WaldeValidationError,
} from '@/sdk/domain/errors';

/**
 * The GitHub chains (spec issues/2026-12-18-github-integration, spec-02):
 * the navigation futures refuse `resolve()` with `WaldeUsageError`, the
 * leaves answer a `Result` whose error is a `WaldeError`, the parameters are
 * checked when the chain is built (`WaldeValidationError`), and both admin
 * roots register `github()` and `project({ id }).github()`.
 */

const INSTALLATION: GitHubInstallation = { installationId: '58120394', account: 'alessandro-maggio', accountType: 'user', repositorySelection: 'all', projectIds: ['p-8kq2'] };

const CONNECTION: GitHubConnection = {
  state: 'syncing',
  repository: {
    fullName: 'alessandro-maggio/bonanno-rappresentanze',
    url: 'https://github.com/alessandro-maggio/bonanno-rappresentanze',
    private: true,
  },
  branch: 'walde',
  lastSync: null,
  conflict: null,
  installationId: '58120394',
};

type FakeRepo = { [K in keyof GitHubIntegrationRepository]: ReturnType<typeof vi.fn> };

function makeRepo(): FakeRepo {
  return {
    getInstallUrl: vi.fn().mockResolvedValue('https://github.com/apps/walde/installations/new?state=s'),
    getAuthorizeUrl: vi.fn().mockResolvedValue('https://github.com/login/oauth/authorize?state=s'),
    completeAuthorization: vi.fn().mockResolvedValue({ returnTo: 'cli', installation: INSTALLATION, requestedAccount: null, requested: false }),
    getAuthorization: vi.fn().mockResolvedValue(null),
    listInstallations: vi.fn().mockResolvedValue([INSTALLATION]),
    listRepositories: vi.fn().mockResolvedValue([{ fullName: 'bonanno/site', private: true, defaultBranch: 'main' }]),
    getConnection: vi.fn().mockResolvedValue(CONNECTION),
    connect: vi.fn().mockResolvedValue(CONNECTION),
    startSync: vi.fn().mockResolvedValue(CONNECTION),
    disconnect: vi.fn().mockResolvedValue(undefined),
  };
}

function github(repo: FakeRepo): GitHubFuture {
  return new GitHubFuture({ githubRepo: repo as unknown as GitHubIntegrationRepository });
}

function project(repo: FakeRepo): ProjectGitHubFuture {
  return new ProjectGitHubFuture({ githubRepo: repo as unknown as GitHubIntegrationRepository, projectId: 'p-8kq2' });
}

const CONNECT = {
  installationId: '58120394',
  repository: { create: { name: 'bonanno-rappresentanze', private: true } },
  branch: 'walde',
};

describe('GitHubFuture', () => {
  it('refuses resolve() on every navigation future with WaldeUsageError, touching no repository', async () => {
    const repo = makeRepo();
    const navigations = [
      github(repo),
      github(repo).authorization(),
      github(repo).installations(),
      github(repo).installation({ installationId: '1' }),
      github(repo).installation({ installationId: '1' }).repositories(),
      project(repo),
    ];
    for (const future of navigations) {
      await expect(future.resolve()).rejects.toBeInstanceOf(WaldeUsageError);
    }
    expect(navigations[1]).toBeInstanceOf(GitHubAuthorizationFuture);
    expect(navigations[2]).toBeInstanceOf(GitHubInstallationsFuture);
    expect(navigations[3]).toBeInstanceOf(GitHubInstallationFuture);
    expect(navigations[4]).toBeInstanceOf(GitHubRepositoriesFuture);
    for (const call of Object.values(repo)) {
      expect(call).not.toHaveBeenCalled();
    }
  });

  it('installUrl and authorizeUrl answer { url } for a hub path or cli', async () => {
    const repo = makeRepo();
    expect((await github(repo).installUrl({ returnTo: '/project/p-8kq2/settings/github' }).resolve()).unwrap())
      .toEqual({ url: 'https://github.com/apps/walde/installations/new?state=s' });
    expect(repo.getInstallUrl).toHaveBeenCalledWith({ returnTo: '/project/p-8kq2/settings/github' });
    expect((await github(repo).authorizeUrl({ returnTo: 'cli' }).resolve()).unwrap())
      .toEqual({ url: 'https://github.com/login/oauth/authorize?state=s' });
    expect(repo.getAuthorizeUrl).toHaveBeenCalledWith({ returnTo: 'cli' });
  });

  it('refuses a returnTo that is neither cli nor a path starting with one slash, when the chain is built', () => {
    const repo = makeRepo();
    for (const returnTo of ['https://evil.example', '//evil.example', 'project/p', '', undefined]) {
      expect(() => github(repo).installUrl({ returnTo: returnTo as string })).toThrow(WaldeValidationError);
      expect(() => github(repo).authorizeUrl({ returnTo: returnTo as string })).toThrow(WaldeValidationError);
    }
    expect(repo.getInstallUrl).not.toHaveBeenCalled();
  });

  it('completeAuthorization sends what GitHub returned, nulls included, and checks its shape first', async () => {
    const repo = makeRepo();
    const input = { code: '0f9b3c', state: 'eyJ0bnQiOi', installationId: '58120394', setupAction: 'install' as const };
    expect((await github(repo).completeAuthorization(input).resolve()).unwrap()).toMatchObject({ requested: false, installation: INSTALLATION });
    expect(repo.completeAuthorization).toHaveBeenCalledWith(input);

    await github(repo).completeAuthorization({ code: 'c', state: 's', installationId: null, setupAction: null }).resolve();
    expect(repo.completeAuthorization).toHaveBeenLastCalledWith({ code: 'c', state: 's', installationId: null, setupAction: null });

    expect(() => github(repo).completeAuthorization({ ...input, code: '' })).toThrow(WaldeValidationError);
    expect(() => github(repo).completeAuthorization({ ...input, state: '' })).toThrow(WaldeValidationError);
    expect(() => github(repo).completeAuthorization({ ...input, installationId: '' })).toThrow(WaldeValidationError);
    expect(() => github(repo).completeAuthorization({ ...input, setupAction: 'other' as never })).toThrow(WaldeValidationError);
  });

  it('reads the authorization, the installations and an installation\'s repositories', async () => {
    const repo = makeRepo();
    expect((await github(repo).authorization().get().resolve()).unwrap()).toBeNull();
    expect((await github(repo).installations().list().resolve()).unwrap()).toEqual([INSTALLATION]);
    const listed = await github(repo).installation({ installationId: '58120394' }).repositories().list({ query: 'bon' }).resolve();
    expect(listed.unwrap()).toEqual([{ fullName: 'bonanno/site', private: true, defaultBranch: 'main' }]);
    expect(repo.listRepositories).toHaveBeenCalledWith({ installationId: '58120394', query: 'bon' });
    await github(repo).installation({ installationId: '58120394' }).repositories().list({ query: '' }).resolve();
    expect(repo.listRepositories).toHaveBeenLastCalledWith({ installationId: '58120394', query: '' });
  });

  it('refuses an empty installation id and a missing query when the chain is built', () => {
    const repo = makeRepo();
    expect(() => github(repo).installation({ installationId: '' })).toThrow(WaldeValidationError);
    expect(() => github(repo).installation({ installationId: '1' }).repositories().list({} as { query: string })).toThrow(WaldeValidationError);
  });

  it('resolves a refusal to err(WaldeGithubError) and a bare rejection to a WaldeError', async () => {
    const repo = makeRepo();
    const refused = new WaldeGithubError('invalid-state', 'The state is forged or expired.');
    repo.completeAuthorization.mockRejectedValueOnce(refused);
    const completed = await github(repo).completeAuthorization({ code: 'c', state: 's', installationId: null, setupAction: null }).resolve();
    expect(completed.unwrapErr()).toBe(refused);

    repo.listInstallations.mockRejectedValueOnce(new Error('socket hang up'));
    const listed = await github(repo).installations().list().resolve();
    expect(listed.unwrapErr()).toBeInstanceOf(WaldeUnexpectedError);
    expect(listed.unwrapErr().message).toBe('socket hang up');
  });
});

describe('ProjectGitHubFuture', () => {
  it('get, sync, replaceBranch and disconnect ride the repository with the project id', async () => {
    const repo = makeRepo();
    expect((await project(repo).get().resolve()).unwrap()).toBe(CONNECTION);
    expect(repo.getConnection).toHaveBeenCalledWith({ projectId: 'p-8kq2' });
    await project(repo).sync().resolve();
    await project(repo).replaceBranch().resolve();
    expect(repo.startSync.mock.calls).toEqual([[{ projectId: 'p-8kq2', mode: 'sync' }], [{ projectId: 'p-8kq2', mode: 'replace' }]]);
    expect((await project(repo).disconnect().resolve()).isOk()).toBe(true);
    expect(repo.disconnect).toHaveBeenCalledWith({ projectId: 'p-8kq2' });
  });

  it('connect sends a create or an existing repository and answers the connection syncing', async () => {
    const repo = makeRepo();
    expect((await project(repo).connect(CONNECT).resolve()).unwrap()).toBe(CONNECTION);
    expect(repo.connect).toHaveBeenCalledWith({ projectId: 'p-8kq2', connect: CONNECT });
    const existing = { installationId: '58120394', repository: { existing: 'bonanno/site' }, branch: 'website' };
    await project(repo).connect(existing).resolve();
    expect(repo.connect).toHaveBeenLastCalledWith({ projectId: 'p-8kq2', connect: existing });
  });

  it('checks the shape of connect\'s input when the chain is built, leaving the platform\'s rules to the platform', () => {
    const repo = makeRepo();
    const invalid: unknown[] = [
      { ...CONNECT, installationId: '' },
      { ...CONNECT, branch: '' },
      { ...CONNECT, repository: {} },
      { ...CONNECT, repository: { create: { name: 'x', private: true }, existing: 'a/b' } },
      { ...CONNECT, repository: { create: { name: '', private: true } } },
      { ...CONNECT, repository: { create: { name: 'x' } } },
      { ...CONNECT, repository: { existing: 'no-slash' } },
      { ...CONNECT, repository: { existing: 'a/b/c' } },
    ];
    for (const input of invalid) {
      expect(() => project(repo).connect(input as typeof CONNECT)).toThrow(WaldeValidationError);
    }
    // A name or a branch GitHub would refuse still reaches the platform, which answers invalid-name or invalid-branch.
    expect(() => project(repo).connect({ ...CONNECT, branch: 'walde-sync', repository: { create: { name: 'bad name!', private: false } } })).not.toThrow();
    expect(repo.connect).not.toHaveBeenCalled();
  });
});

describe('admin roots register the GitHub subjects', () => {
  it('WaldeAdminBrowser and WaldeAdmin answer github() and project({ id }).github() over the configured repository', async () => {
    for (const make of [
      (repo: FakeRepo) => new WaldeAdminBrowser({ githubRepo: repo, projectsRepo: {} } as unknown as WaldeAdminBrowserConfig),
      (repo: FakeRepo) => new WaldeAdmin({ githubRepo: repo, projectsRepo: {} } as unknown as ConstructorParameters<typeof WaldeAdmin>[0]),
    ]) {
      const repo = makeRepo();
      const admin = make(repo);
      expect(admin.github()).toBeInstanceOf(GitHubFuture);
      expect((await admin.github().installations().list().resolve()).unwrap()).toEqual([INSTALLATION]);
      expect(admin.project({ id: 'p-8kq2' }).github()).toBeInstanceOf(ProjectGitHubFuture);
      expect((await admin.project({ id: 'p-8kq2' }).github().get().resolve()).unwrap()).toBe(CONNECTION);
      expect(repo.getConnection).toHaveBeenCalledWith({ projectId: 'p-8kq2' });
    }
  });

  it('MakeWaldeAdmin wires project({ id }).github().get() to GET /v1/projects/{id}/github, and a missing route to a configuration error', async () => {
    const fetchImpl = vi.fn<FetchImplementation>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ payload: { connection: null }, metadata: {} }), { status: 200, headers: { 'content-type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Not Found' }), { status: 404, headers: { 'content-type': 'application/json' } }));
    const admin = MakeWaldeAdmin({
      credentialsProvider: new MockCredentialsProvider(),
      endpoint: 'https://api.walde.ai',
      wsEndpoint: 'wss://ws.walde.ai',
      clientId: 'client-id',
      region: 'eu-central-1',
      userPoolId: 'eu-central-1_pool',
      fetchImpl,
    });

    expect((await admin.project({ id: 'p-8kq2' }).github().get().resolve()).unwrap()).toBeNull();
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe('https://api.walde.ai/v1/projects/p-8kq2/github');

    const missing = await admin.github().installations().list().resolve();
    expect(missing.unwrapErr()).toBeInstanceOf(WaldeConfigurationError);
    expect(missing.unwrapErr().message).toBe('This platform version has no GitHub integration.');
  });
});
