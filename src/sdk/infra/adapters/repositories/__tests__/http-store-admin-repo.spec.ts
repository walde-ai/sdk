import { describe, expect, it, vi } from 'vitest';

import type { ApiClient } from '@/sdk/infra/adapters/api-client';
import { HttpStoreAdminRepository } from '@/sdk/infra/adapters/repositories/http-store-admin-repo';

describe('HttpStoreAdminRepository', () => {
  it('calls the five store endpoints, strips apiVersion, sorts summaries by name, and maps get to Option', async () => {
    const apiClient = {
      get: vi.fn(async () => [
        {
          apiVersion: '2026-12-12',
          name: 'notes',
          tableName: 'site-1-store-notes',
          partitionKey: 'id',
          terminationProtection: false,
          schemaVersion: '',
          schemaVersionCount: 0,
          jsonSchema: {},
          approximateItemCount: 0,
          approximateSizeBytes: 0,
          createdAt: '2026-12-05T10:00:00.000Z',
          updatedAt: '2026-12-05T10:00:00.000Z',
        },
        {
          apiVersion: '2026-12-12',
          name: 'leads',
          tableName: 'site-1-store-leads',
          partitionKey: 'email',
          sortKey: 'createdAt',
          indexes: [{ name: 'byStatus', partitionKey: 'status', sortKey: '', status: 'creating' }],
          terminationProtection: true,
          schemaVersion: '2026-12-05',
          schemaVersionCount: 1,
          jsonSchema: { type: 'object' },
          approximateItemCount: 10,
          approximateSizeBytes: 1000,
          createdAt: '2026-12-05T10:00:00.000Z',
          updatedAt: '2026-12-06T10:00:00.000Z',
        },
      ]),
      post: vi.fn(async (path: string, body: unknown) => {
        if (path.endsWith('/scan')) {
          return { apiVersion: '2026-12-12', items: [{ email: 'ada@example.com' }], nextCursor: 'next' };
        }
        if (path.endsWith('/items/get')) {
          const req = body as { key: { email: string } };
          return req.key.email === 'ada@example.com'
            ? { found: true, document: { email: 'ada@example.com' } }
            : { found: false, document: {} };
        }
        if (path.endsWith('/items/put')) {
          const req = body as { document: Record<string, unknown> };
          return { ...req.document, schemaVersion: '2026-12-05' };
        }
        return {};
      }),
    } as unknown as ApiClient;

    const repo = new HttpStoreAdminRepository(apiClient);

    const listed = await repo.list('site-1');
    expect(apiClient.get).toHaveBeenCalledWith('/v1/sites/site-1/stores');
    expect(listed.map((s) => s.name)).toEqual(['leads', 'notes']);
    expect('apiVersion' in listed[0]).toBe(false);
    expect('read' in listed[0]).toBe(false);
    expect('write' in listed[0]).toBe(false);
    expect(listed[0].sortKey).toBe('createdAt');
    expect(listed[0].indexes).toEqual([{ name: 'byStatus', partitionKey: 'status', sortKey: '', status: 'creating' }]);
    // An entry without the fields (an API before sort keys) reads as no sort key and no index.
    expect(listed[1].sortKey).toBe('');
    expect(listed[1].indexes).toEqual([]);

    const scanned = await repo.scan({ siteId: 'site-1', storeName: 'leads', limit: 25, cursor: 'c1', search: 'ada' });
    expect(apiClient.post).toHaveBeenCalledWith('/v1/sites/site-1/stores/leads/scan', {
      limit: 25,
      cursor: 'c1',
      search: 'ada',
    });
    expect(scanned).toEqual({ items: [{ email: 'ada@example.com' }], nextCursor: 'next' });
    expect('apiVersion' in scanned).toBe(false);

    const found = await repo.get({ siteId: 'site-1', storeName: 'leads', key: { email: 'ada@example.com' } });
    expect(found.isSome()).toBe(true);
    if (found.isSome()) {
      expect(found.value).toEqual({ email: 'ada@example.com' });
    }

    const missing = await repo.get({ siteId: 'site-1', storeName: 'leads', key: { email: 'nobody@example.com' } });
    expect(missing.isNone()).toBe(true);

    const put = await repo.put({ siteId: 'site-1', storeName: 'leads', document: { email: 'ada@example.com' } });
    expect(put).toEqual({ email: 'ada@example.com', schemaVersion: '2026-12-05' });

    await repo.delete({ siteId: 'site-1', storeName: 'leads', key: { email: 'ada@example.com' } });
    expect(apiClient.post).toHaveBeenLastCalledWith('/v1/sites/site-1/stores/leads/items/delete', {
      key: { email: 'ada@example.com' },
    });
  });

  it('sends a composite key object of two attributes as it is to items/get and items/delete', async () => {
    const apiClient = {
      get: vi.fn(),
      post: vi.fn(async () => ({ found: false, document: {} })),
    } as unknown as ApiClient;
    const repo = new HttpStoreAdminRepository(apiClient);
    const key = { customerId: 'cus_rossi', invoiceId: '2026-0042' };

    await repo.get({ siteId: 'site-1', storeName: 'invoices', key });
    expect(apiClient.post).toHaveBeenLastCalledWith('/v1/sites/site-1/stores/invoices/items/get', { key });

    await repo.delete({ siteId: 'site-1', storeName: 'invoices', key });
    expect(apiClient.post).toHaveBeenLastCalledWith('/v1/sites/site-1/stores/invoices/items/delete', { key });
  });
});
