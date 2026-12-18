import { describe, expect, it, vi } from 'vitest';

import { WaldeLedgerError, WaldeValidationError } from '@/sdk/domain/errors';
import type { ApiClient } from '@/sdk/infra/adapters/api-client';
import { HttpLedgerAdminRepository } from '@/sdk/infra/adapters/repositories/http-ledger-admin-repo';
import { SiteLedgersFuture, siteLedgerFuture } from '../site-ledgers-future';

const WIRE_ENTRY = {
  id: 'inv-1',
  book: 'acme',
  date: '2026-12-17',
  recordedAt: '2026-12-17T10:00:00.000Z',
  description: 'Invoice',
  lines: [
    { line: 1, account: '1200', currency: 'EUR', debit: '122000', credit: '0', memo: '' },
    { line: 2, account: '4000', currency: 'EUR', debit: '0', credit: '122000', memo: '' },
  ],
  metadata: { invoice: 'inv-1' },
  postedBy: 'ops@example.com',
  reverses: '',
  reversedBy: '',
};

function client(post: (path: string, body: Record<string, unknown>) => unknown): { api: ApiClient; posts: Array<{ path: string; body: Record<string, unknown> }> } {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  const api = {
    get: vi.fn(async () => [
      { name: 'sales', chart: 'italian-gaap', books: 2, terminationProtection: true },
      { name: 'ap', chart: 'italian-gaap', books: 0, terminationProtection: false },
    ]),
    post: vi.fn(async (path: string, body: Record<string, unknown>) => {
      posts.push({ path, body });
      return post(path, body);
    }),
  } as unknown as ApiClient;
  return { api, posts };
}

describe('site ledgers admin futures', () => {
  it('lists the ledgers sorted by name', async () => {
    const { api } = client(() => ({}));
    const ledgers = await new SiteLedgersFuture(new HttpLedgerAdminRepository(api), 'site-1').list().resolve();
    expect(ledgers.unwrap().map((ledger) => ledger.name)).toEqual(['ap', 'sales']);
    expect(api.get).toHaveBeenCalledWith('/v1/sites/site-1/ledgers');
  });

  it('posts with amounts as decimal strings and answers bigint amounts', async () => {
    const { api, posts } = client(() => ({ outcome: 'posted', entry: WIRE_ENTRY }));
    const ledger = siteLedgerFuture(new HttpLedgerAdminRepository(api), 'site-1', { name: 'sales' });
    const posted = await ledger.book({ id: 'acme' }).entries().post({
      id: 'inv-1',
      date: '2026-12-17',
      lines: [{ account: '1200', currency: 'EUR', debit: 122000n }, { account: '4000', currency: 'EUR', credit: 122000n }],
      metadata: { invoice: 'inv-1' },
    }).resolve();
    expect(posted.unwrap().outcome).toBe('posted');
    expect(posted.unwrap().entry.lines[0].debit).toBe(122000n);
    expect(posts[0].path).toBe('/v1/sites/site-1/ledgers/sales/operations');
    expect(posts[0].body).toMatchObject({ op: 'entries-post', book: 'acme', entry: { lines: [{ debit: '122000' }, { credit: '122000' }] } });
  });

  it('names every operation and its fields', async () => {
    const answers: Record<string, unknown> = {
      'books-list': { items: [{ id: 'acme', firstPostedAt: '2026-12-17T10:00:00.000Z' }], nextCursor: '' },
      'entries-get': { entry: null },
      'entries-list': { items: [WIRE_ENTRY], nextCursor: 'next' },
      'entries-reverse': { outcome: 'duplicate', entry: { ...WIRE_ENTRY, id: 'reversal:inv-1', reverses: 'inv-1' } },
      balance: { balance: { account: '4000', currency: 'EUR', type: 'income', normalBalance: 'credit', debits: '0', credits: '122000', net: '-122000', balance: '122000', updatedAt: 'x' } },
      balances: { items: [] },
      'trial-balance': { groups: [{ type: 'asset', rows: [], totals: {} }], totals: { EUR: { debits: '5', credits: '5' } }, consistency: 'balanced-reread' },
      lines: { items: [{ entryId: 'inv-1', line: 1, date: '2026-12-17', recordedAt: 'x', description: '', currency: 'EUR', debit: '7', credit: '0', memo: '' }], nextCursor: '' },
      audit: { checked: 3, discrepancies: [{ account: '1200', stored: { debits: '2', credits: '0' }, folded: { debits: '1', credits: '0' } }], nextCursor: '' },
    };
    const { api, posts } = client((_path, body) => answers[body.op as string]);
    const ledger = siteLedgerFuture(new HttpLedgerAdminRepository(api), 'site-1', { name: 'sales' });
    const book = ledger.book({ id: 'acme' });
    expect((await ledger.books().list().limit(5).resolve()).unwrap().items[0].id).toBe('acme');
    expect((await book.entries().get('inv-1').resolve()).unwrap().isNone()).toBe(true);
    expect((await book.entries().list().from('2026-12-01T00:00:00.000Z').limit(1).resolve()).unwrap().nextCursor).toBe('next');
    expect((await book.entries().reverse('inv-1', { date: '2026-12-18' }).resolve()).unwrap().outcome).toBe('duplicate');
    const balance = (await book.balance({ account: '4000' }).resolve()).unwrap();
    expect([balance.net, balance.balance]).toEqual([-122000n, 122000n]);
    expect((await book.balances({ accounts: ['4000'] }).resolve()).unwrap()).toEqual([]);
    const trial = (await book.trialBalance().resolve()).unwrap();
    expect(trial.consistency).toBe('balanced-reread');
    expect(trial.totals.EUR.debits).toBe(5n);
    expect((await book.lines({ account: '1200' }).resolve()).unwrap().items[0].debit).toBe(7n);
    const audit = (await book.audit().cursor('c1').resolve()).unwrap();
    expect(audit.discrepancies[0].stored.debits).toBe(2n);
    expect(posts.map((post) => post.body)).toEqual([
      { op: 'books-list', limit: 5 },
      { op: 'entries-get', book: 'acme', id: 'inv-1' },
      { op: 'entries-list', book: 'acme', from: '2026-12-01T00:00:00.000Z', limit: 1 },
      { op: 'entries-reverse', book: 'acme', id: 'inv-1', date: '2026-12-18' },
      { op: 'balance', book: 'acme', account: '4000' },
      { op: 'balances', book: 'acme', accounts: ['4000'] },
      { op: 'trial-balance', book: 'acme' },
      { op: 'lines', book: 'acme', account: '1200' },
      { op: 'audit', book: 'acme', cursor: 'c1' },
    ]);
  });

  it('maps a ledger/<reason>: failure to WaldeLedgerError and keeps other failures', async () => {
    const { api } = client((_path, body) => {
      throw new WaldeValidationError(body.op === 'balance' ? 'ledger/unknown-account: No account "9" in book "acme" of chart "italian-gaap".' : 'Bad request');
    });
    const book = siteLedgerFuture(new HttpLedgerAdminRepository(api), 'site-1', { name: 'sales' }).book({ id: 'acme' });
    const refused = (await book.balance({ account: '9' }).resolve()).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeLedgerError);
    expect((refused as WaldeLedgerError).reason).toBe('unknown-account');
    expect(refused.message).toBe('No account "9" in book "acme" of chart "italian-gaap".');
    expect((await book.trialBalance().resolve()).unwrapErr()).not.toBeInstanceOf(WaldeLedgerError);
  });

  it('refuses an invalid ledger name eagerly', () => {
    const { api } = client(() => ({}));
    expect(() => siteLedgerFuture(new HttpLedgerAdminRepository(api), 'site-1', { name: 'Sales' })).toThrow(/Invalid ledger name/);
  });
});
