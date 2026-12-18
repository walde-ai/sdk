import { describe, expect, it, vi } from 'vitest';

import { WaldeChartError, WaldeConfigurationError, WaldeValidationError } from '@/sdk/domain/errors';
import type { ApiClient } from '@/sdk/infra/adapters/api-client';
import { HttpChartAdminRepository, toChartAdminError } from '@/sdk/infra/adapters/repositories/http-chart-admin-repo';
import { SiteChartsFuture, siteChartFuture } from '../site-charts-future';

const ACCOUNT = {
  book: 'acme-srl',
  code: '1500',
  name: 'Equipment',
  type: 'asset',
  normalBalance: 'debit',
  currency: 'EUR',
  status: 'active',
  properties: {},
  createdAt: '2026-12-19T10:00:00.000Z',
  updatedAt: '2026-12-19T10:00:00.000Z',
};

function client(post: (path: string, body: Record<string, unknown>) => unknown): { api: ApiClient; posts: Array<{ path: string; body: Record<string, unknown> }> } {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  const api = {
    get: vi.fn(async () => [
      { name: 'us-gaap', terminationProtection: false, ledgers: ['sales', 'ar'] },
      { name: 'italian-gaap', terminationProtection: true },
    ]),
    post: vi.fn(async (path: string, body: Record<string, unknown>) => {
      posts.push({ path, body });
      return post(path, body);
    }),
  } as unknown as ApiClient;
  return { api, posts };
}

describe('site charts admin futures', () => {
  it('lists the charts sorted by name', async () => {
    const { api } = client(() => ({}));
    const charts = await new SiteChartsFuture(new HttpChartAdminRepository(api), 'site-1').list().resolve();
    expect(charts.unwrap()).toEqual([
      { name: 'italian-gaap', terminationProtection: true, ledgers: [] },
      { name: 'us-gaap', terminationProtection: false, ledgers: ['ar', 'sales'] },
    ]);
    expect(api.get).toHaveBeenCalledWith('/v1/sites/site-1/charts');
  });

  it('posts every operation flat with op and book to the operations endpoint', async () => {
    const { api, posts } = client((_path, body) => {
      switch (body.op) {
        case 'accounts-list': return { items: [ACCOUNT], nextCursor: '1500' };
        case 'accounts-get': return { account: body.code === '1500' ? ACCOUNT : null };
        case 'accounts-create': return { outcome: 'created', account: ACCOUNT };
        default: return { account: ACCOUNT };
      }
    });
    const book = siteChartFuture(new HttpChartAdminRepository(api), 'site-1', { name: 'italian-gaap' }).book({ id: 'acme-srl' });

    expect((await book.list().limit(20).cursor('1200').resolve()).unwrap()).toEqual({ items: [ACCOUNT], nextCursor: '1500' });
    expect((await book.account('1500').get().resolve()).unwrap().isSome()).toBe(true);
    expect((await book.account('9999').get().resolve()).unwrap().isNone()).toBe(true);
    expect((await book.create({ code: '1500', name: 'Equipment', type: 'asset', normalBalance: 'debit', currency: 'EUR' }).resolve()).unwrap().outcome).toBe('created');
    await book.account('1500').rename({ name: 'Machinery' }).resolve();
    await book.account('1500').properties().set({ a: 1 }).resolve();
    await book.account('1500').properties().patch({ a: null }).resolve();
    await book.account('1500').deactivate().resolve();
    await book.account('1500').reactivate().resolve();

    expect(posts.every((post) => post.path === '/v1/sites/site-1/charts/italian-gaap/operations')).toBe(true);
    expect(posts.map((post) => post.body)).toEqual([
      { op: 'accounts-list', limit: 20, cursor: '1200', book: 'acme-srl' },
      { op: 'accounts-get', code: '1500', book: 'acme-srl' },
      { op: 'accounts-get', code: '9999', book: 'acme-srl' },
      { op: 'accounts-create', account: { code: '1500', name: 'Equipment', type: 'asset', normalBalance: 'debit', currency: 'EUR' }, book: 'acme-srl' },
      { op: 'accounts-rename', code: '1500', name: 'Machinery', book: 'acme-srl' },
      { op: 'accounts-properties-set', code: '1500', properties: { a: 1 }, book: 'acme-srl' },
      { op: 'accounts-properties-patch', code: '1500', patch: { a: null }, book: 'acme-srl' },
      { op: 'accounts-deactivate', code: '1500', book: 'acme-srl' },
      { op: 'accounts-reactivate', code: '1500', book: 'acme-srl' },
    ]);
  });

  it('answers a chart/<reason>: refusal as WaldeChartError, with the conflicting fields', async () => {
    const { api } = client(() => {
      throw new WaldeValidationError('chart/account-conflict: Account 1500 of book acme-srl exists with different values of: type, currency', { statusCode: 409 });
    });
    const result = await siteChartFuture(new HttpChartAdminRepository(api), 'site-1', { name: 'italian-gaap' })
      .book({ id: 'acme-srl' })
      .create({ code: '1500', name: 'Equipment', type: 'liability', normalBalance: 'credit', currency: 'USD' })
      .resolve();
    const error = result.unwrapErr() as WaldeChartError;
    expect(error).toBeInstanceOf(WaldeChartError);
    expect(error.reason).toBe('account-conflict');
    expect(error.message).toBe('Account 1500 of book acme-srl exists with different values of: type, currency');
    expect(error.details?.fields).toEqual(['type', 'currency']);
    expect(error.details?.statusCode).toBe(409);
  });

  it('keeps any other failure as it is', () => {
    const plain = new WaldeValidationError('Request failed with status 400', { statusCode: 400 });
    expect(toChartAdminError(plain)).toBe(plain);
    const unknownReason = new Error('chart/sideways: nope');
    expect(toChartAdminError(unknownReason)).toBe(unknownReason);
    const notFound = toChartAdminError(new Error('chart/not-found: Chart "x" is not deployed')) as WaldeChartError;
    expect(notFound.reason).toBe('not-found');
  });

  it('checks names, books, codes and limits eagerly', () => {
    const repo = new HttpChartAdminRepository(client(() => ({})).api);
    expect(() => siteChartFuture(repo, 'site-1', { name: 'Italian' })).toThrow(WaldeConfigurationError);
    const chart = siteChartFuture(repo, 'site-1', { name: 'italian-gaap' });
    expect(() => chart.book({ id: 'a#b' })).toThrow(WaldeValidationError);
    expect(() => chart.book({ id: 'acme' }).account('')).toThrow(WaldeValidationError);
    expect(() => chart.book({ id: 'acme' }).list().limit(0)).toThrow(WaldeValidationError);
    expect(() => chart.book({ id: 'acme' }).list().limit(101)).toThrow(WaldeValidationError);
  });
});
