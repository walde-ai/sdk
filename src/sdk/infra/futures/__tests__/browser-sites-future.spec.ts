import { describe, it, expect, vi } from 'vitest';

import { Site, SiteState } from '@/sdk/domain/entities';
import { type SiteRepository } from '@/sdk/domain/ports/out/site-repository';
import { BrowserSitesFuture } from '@/sdk/infra/futures/browser-sites-future';
import { WaldeAdminBrowser } from '@/sdk/infra/futures/walde-admin-browser';

function makeRepo(): SiteRepository & {
  getAll: ReturnType<typeof vi.fn>;
  save: ReturnType<typeof vi.fn>;
  setDefaultLocale: ReturnType<typeof vi.fn>;
} {
  return {
    getAll: vi.fn(),
    save: vi.fn(),
    get: vi.fn(),
    addCustomDomain: vi.fn(),
    associateCertificates: vi.fn(),
    setDefaultLocale: vi.fn(),
  };
}

describe('BrowserSitesFuture', () => {
  it('list resolves to the repository site collection', async () => {
    const repo = makeRepo();
    const sites = [new Site('site-1', 'One', SiteState.UPDATED, 'eu-central-1')];
    repo.getAll.mockResolvedValue(sites);

    const result = await new BrowserSitesFuture(repo).list().resolve();

    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value).toBe(sites);
    }
    expect(repo.getAll).toHaveBeenCalledTimes(1);
  });

  it('list carries the repository failure string', async () => {
    const repo = makeRepo();
    repo.getAll.mockRejectedValue(new Error('Forbidden'));

    const result = await new BrowserSitesFuture(repo).list().resolve();

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error).toBe('Forbidden');
    }
  });

  it('create resolves to the created site in its post-request state', async () => {
    const repo = makeRepo();
    const saved = new Site('server-1', 'my-site', SiteState.UPDATE_REQUESTED, 'eu-central-1');
    repo.save.mockResolvedValue(saved);

    const result = await new BrowserSitesFuture(repo).create({ name: 'my-site', region: 'eu-central-1' }).resolve();

    expect(repo.save).toHaveBeenCalledWith(new Site('', 'my-site', SiteState.UPDATE_REQUESTED, 'eu-central-1'));
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value).toBe(saved);
    }
  });

  it('create carries the repository failure string', async () => {
    const repo = makeRepo();
    repo.save.mockRejectedValue(new Error('Invalid site name format'));

    const result = await new BrowserSitesFuture(repo).create({ name: 'bad!', region: 'eu-central-1' }).resolve();

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error).toBe('Invalid site name format');
    }
  });

  it('create forwards the defaultLocale as a declared language on the site it saves', async () => {
    const repo = makeRepo();
    repo.save.mockResolvedValue(new Site('server-1', 'my-site', SiteState.UPDATE_REQUESTED, 'eu-central-1'));

    const result = await new BrowserSitesFuture(repo)
      .create({ name: 'my-site', region: 'eu-central-1', defaultLocale: 'it-it' })
      .resolve();

    const saved = repo.save.mock.calls[0]![0] as Site;
    expect(saved.defaultLocale.isSome()).toBe(true);
    if (saved.defaultLocale.isSome()) {
      expect(saved.defaultLocale.value).toBe('it-it');
    }
    expect(result.isOk()).toBe(true);
  });

  it('create without a defaultLocale saves an undeclared site', async () => {
    const repo = makeRepo();
    repo.save.mockResolvedValue(new Site('server-1', 'my-site', SiteState.UPDATE_REQUESTED, 'eu-central-1'));

    await new BrowserSitesFuture(repo).create({ name: 'my-site', region: 'eu-central-1' }).resolve();

    const saved = repo.save.mock.calls[0]![0] as Site;
    expect(saved.defaultLocale.isNone()).toBe(true);
  });

  it('rejects a resolve with no operation', async () => {
    const repo = makeRepo();

    const result = await new BrowserSitesFuture(repo).resolve();

    expect(result.isErr()).toBe(true);
  });
});

describe('WaldeAdminBrowser.sites()', () => {
  it('returns a BrowserSitesFuture wired to the configured site repository', async () => {
    const repo = makeRepo();
    repo.getAll.mockResolvedValue([]);
    const admin = new WaldeAdminBrowser({
      credentialsProvider: {} as never,
      sitesRepo: repo,
      projectsRepo: {} as never,
      briefRepo: {} as never,
      knowledgeBaseRepo: {} as never,
      formatsRepo: {} as never,
      contentRepo: {} as never,
      uiUploadCredentialsRepo: {} as never,
      assetUploadCredentialsRepo: {} as never,
      cacheInvalidationRepo: {} as never,
      s3FilesRepoFactory: {} as never,
      s3AssetFilesRepoFactory: {} as never,
      backendCommunication: {} as never,
      wsEndpoint: '',
      tokenProvider: {} as never,
      tokenRefreshProvider: {} as never,
      webSocketClientFactory: {} as never,
      assetEventRepo: {} as never,
      chatSessionRepo: {} as never,
    });

    const result = await admin.sites().list().resolve();

    expect(result.isOk()).toBe(true);
    expect(repo.getAll).toHaveBeenCalledTimes(1);
  });
});
