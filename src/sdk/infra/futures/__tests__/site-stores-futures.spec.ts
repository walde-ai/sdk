import { describe, expect, it, vi } from 'vitest';

import { none, some } from '@/std';
import type { SiteStoreSummary } from '@/sdk/domain/entities/site-store';
import { WaldeConfigurationError, WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import type { StoreAdminRepository } from '@/sdk/domain/ports/out/store-admin-repository';
import { BrowserSiteFuture } from '@/sdk/infra/futures/browser-site-future';
import { SiteStoresFuture } from '@/sdk/infra/futures/site-stores-future';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { WaldeAdminBrowser, type WaldeAdminBrowserConfig } from '@/sdk/infra/futures/walde-admin-browser';

const SUMMARY: SiteStoreSummary = {
  name: 'leads',
  tableName: 'site-1-store-leads',
  partitionKey: 'email',
  sortKey: '',
  indexes: [],
  terminationProtection: true,
  schemaVersion: '2026-12-05',
  schemaVersionCount: 2,
  jsonSchema: { type: 'object' },
  approximateItemCount: 12,
  approximateSizeBytes: 2048,
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: '2026-12-08T09:12:00.000Z',
};

function makeFakeRepo(): StoreAdminRepository {
  return {
    list: vi.fn(async () => [SUMMARY]),
    scan: vi.fn(async () => ({ items: [{ email: 'ada@example.com' }], nextCursor: 'cur-1' })),
    get: vi.fn(async ({ key }) => (key.email === 'ada@example.com' ? some({ email: 'ada@example.com' }) : none())),
    put: vi.fn(async ({ document }) => ({ ...document, schemaVersion: '2026-12-05' })),
    delete: vi.fn(async () => undefined),
  };
}

describe('Site stores admin futures', () => {
  it('navigation futures refuse direct resolution with WaldeUsageError', async () => {
    const repo = makeFakeRepo();
    const stores = new SiteStoresFuture({ storeAdminRepo: repo, siteId: 'site-1' });
    const store = stores.store({ name: 'leads' });
    const item = store.item({ email: 'ada@example.com' });

    await expect(stores.resolve()).rejects.toBeInstanceOf(WaldeUsageError);
    await expect(store.resolve()).rejects.toBeInstanceOf(WaldeUsageError);
    await expect(item.resolve()).rejects.toBeInstanceOf(WaldeUsageError);
  });

  it('store({ name }) validates the store name eagerly with WaldeConfigurationError', () => {
    const stores = new SiteStoresFuture({ storeAdminRepo: makeFakeRepo(), siteId: 'site-1' });
    for (const badName of ['', 'Leads', '-leads', 'leads-', 'lead_store', 'a'.repeat(61)]) {
      expect(() => stores.store({ name: badName })).toThrow(WaldeConfigurationError);
    }
    expect(() => stores.store({ name: 'contact-requests' })).not.toThrow();
  });

  it('item(key) validates key shape and UTF-8 byte cap eagerly with WaldeValidationError', () => {
    const store = new SiteStoresFuture({ storeAdminRepo: makeFakeRepo(), siteId: 'site-1' }).store({ name: 'leads' });

    expect(() => store.item(null as never)).toThrow(WaldeValidationError);
    expect(() => store.item([] as never)).toThrow(WaldeValidationError);
    expect(() => store.item({})).toThrow(WaldeValidationError);
    expect(() => store.item({ email: 'a', id: 'b', other: 'c' })).toThrow(WaldeValidationError);
    expect(() => store.item({ email: 'a', id: '' })).toThrow(WaldeValidationError);
    expect(() => store.item({ email: 'a', id: 'b'.repeat(1025) })).toThrow(WaldeValidationError);
    expect(() => store.item({ email: '' })).toThrow(WaldeValidationError);
    expect(() => store.item({ email: 42 as never })).toThrow(WaldeValidationError);
    expect(() => store.item({ email: 'a'.repeat(1025) })).toThrow(WaldeValidationError);
    // 257 4-byte emoji = 1028 UTF-8 bytes > 1024
    expect(() => store.item({ email: '🚀'.repeat(257) })).toThrow(WaldeValidationError);
    expect(() => store.item({ email: 'a'.repeat(1024) })).not.toThrow();
    // A store with a sort key is addressed by both attributes.
    expect(() => store.item({ email: 'a', createdAt: '2026-12-17' })).not.toThrow();
  });

  it('put(document) validates that the document is a plain object with WaldeValidationError', () => {
    const store = new SiteStoresFuture({ storeAdminRepo: makeFakeRepo(), siteId: 'site-1' }).store({ name: 'leads' });

    expect(() => store.put(null as never)).toThrow(WaldeValidationError);
    expect(() => store.put([] as never)).toThrow(WaldeValidationError);
    expect(() => store.put('str' as never)).toThrow(WaldeValidationError);
    expect(() => store.put(new Date() as never)).toThrow(WaldeValidationError);
    expect(() => store.put({ email: 'ada@example.com' })).not.toThrow();
  });

  it('scan() defaults to limit 50, empty cursor and empty search, and validates limit bounds eagerly', async () => {
    const repo = makeFakeRepo();
    const store = new SiteStoresFuture({ storeAdminRepo: repo, siteId: 'site-1' }).store({ name: 'leads' });

    const defaultPage = await store.scan().resolve();
    expect(defaultPage.isOk()).toBe(true);
    expect(repo.scan).toHaveBeenCalledWith({
      siteId: 'site-1',
      storeName: 'leads',
      limit: 50,
      cursor: '',
      search: '',
    });

    const filtered = await store.scan().search('hopper').limit(25).cursor('prev').resolve();
    expect(filtered.isOk()).toBe(true);
    expect(repo.scan).toHaveBeenLastCalledWith({
      siteId: 'site-1',
      storeName: 'leads',
      limit: 25,
      cursor: 'prev',
      search: 'hopper',
    });

    expect(() => store.scan().limit(0)).toThrow(WaldeValidationError);
    expect(() => store.scan().limit(101)).toThrow(WaldeValidationError);
    expect(() => store.scan().limit(1.5)).toThrow(WaldeValidationError);
    expect(() => store.scan().cursor(123 as never)).toThrow(WaldeValidationError);
    expect(() => store.scan().search(123 as never)).toThrow(WaldeValidationError);
  });

  it('resolves list, get, put, and delete through both Node and Browser admins and preserves API error verbatim', async () => {
    const repo = makeFakeRepo();
    const nodeAdmin = new WaldeAdmin({ storeAdminRepo: repo } as ConstructorParameters<typeof WaldeAdmin>[0]);
    const mediator = { execute: vi.fn(async () => null) };
    const browserAdmin = new WaldeAdminBrowser({ storeAdminRepo: repo, mediator } as unknown as WaldeAdminBrowserConfig);

    for (const admin of [nodeAdmin, browserAdmin]) {
      const listed = await admin.site({ id: 'site-1' }).stores().list().resolve();
      expect(listed.isOk()).toBe(true);
      expect(listed.unwrap()).toEqual([SUMMARY]);

      const gotSome = await admin.site({ id: 'site-1' }).stores().store({ name: 'leads' }).item({ email: 'ada@example.com' }).get().resolve();
      expect(gotSome.unwrap().isSome()).toBe(true);

      const gotNone = await admin.site({ id: 'site-1' }).stores().store({ name: 'leads' }).item({ email: 'missing@example.com' }).get().resolve();
      expect(gotNone.unwrap().isNone()).toBe(true);

      const saved = await admin.site({ id: 'site-1' }).stores().store({ name: 'leads' }).put({ email: 'ada@example.com' }).resolve();
      expect(saved.unwrap()).toEqual({ email: 'ada@example.com', schemaVersion: '2026-12-05' });

      const removed = await admin.site({ id: 'site-1' }).stores().store({ name: 'leads' }).item({ email: 'ada@example.com' }).delete().resolve();
      expect(removed.isOk()).toBe(true);
    }

    // Store reads in the browser admin are never mediated.
    expect(mediator.execute).not.toHaveBeenCalled();

    // Errors pass through verbatim.
    (repo.put as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('store/schema-mismatch: lastName (expected string)'));
    const refused = await nodeAdmin.site({ id: 'site-1' }).stores().store({ name: 'leads' }).put({ email: 'ada@example.com' }).resolve();
    expect(refused.isErr()).toBe(true);
    expect(refused.unwrapErr()).toBe('store/schema-mismatch: lastName (expected string)');

    // BrowserSiteFuture without storeAdminRepo throws WaldeConfigurationError on stores().
    expect(() => new BrowserSiteFuture({} as never, 'site-1').stores()).toThrow(WaldeConfigurationError);
  });
});
