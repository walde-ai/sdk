import { describe, expect, it, vi } from 'vitest';

import type { SiteFeed } from '@/sdk/domain/entities/site-feed';
import { WaldeConfigurationError, WaldeUsageError } from '@/sdk/domain/errors';
import type { SiteRepository } from '@/sdk/domain/ports/out/site-repository';
import type { ApiClient } from '@/sdk/infra/adapters/api-client';
import { HttpSiteFeedsRepository } from '@/sdk/infra/adapters/repositories/http-site-feeds-repo';
import { BrowserSiteFuture } from '../browser-site-future';
import { SiteFeedsFuture } from '../site-feeds-future';

const FEEDS: SiteFeed[] = [
  { name: 'announcements', mode: 'public', pools: [], parameters: false, authorize: 'none' },
  { name: 'order-status', mode: 'required', pools: ['customers'], parameters: true, authorize: 'method' },
];

describe('admin.site({ id }).feeds()', () => {
  it('lists the feeds of the site', async () => {
    const feeds = new SiteFeedsFuture({ list: async () => FEEDS }, 'site-1');
    expect((await feeds.list().resolve()).unwrap()).toEqual(FEEDS);
  });

  it('resolves a server failure to its metadata.error', async () => {
    const feeds = new SiteFeedsFuture({ list: async () => { throw new Error('site/not-found: no site site-1'); } }, 'site-1');
    expect((await feeds.list().resolve()).unwrapErr()).toBe('site/not-found: no site site-1');
  });

  it('only navigates', async () => {
    await expect(new SiteFeedsFuture({ list: async () => FEEDS }, 'site-1').resolve()).rejects.toThrow(WaldeUsageError);
  });

  it('is on the browser client, which refuses it without its repository', async () => {
    const siteOf = (siteFeedsRepo?: { list: () => Promise<SiteFeed[]> }): BrowserSiteFuture => new BrowserSiteFuture(
      {} as SiteRepository, 'site-1', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, siteFeedsRepo,
    );
    expect((await siteOf({ list: async () => FEEDS }).feeds().list().resolve()).unwrap()).toEqual(FEEDS);
    expect(() => siteOf().feeds()).toThrow(WaldeConfigurationError);
  });
});

describe('HttpSiteFeedsRepository', () => {
  it('reads the list route, keeps the fields it knows, and sorts by name', async () => {
    const get = vi.fn(async () => [{ ...FEEDS[1], added: 'later' }, FEEDS[0]]);
    const repository = new HttpSiteFeedsRepository({ get } as unknown as ApiClient);

    expect(await repository.list('site 1')).toEqual(FEEDS);
    expect(get).toHaveBeenCalledWith('/v1/sites/site%201/feeds');
  });
});
