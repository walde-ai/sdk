import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  WaldeStoreAccessError,
  WaldeStoreEngineError,
  WaldeStoreSchemaError,
  WaldeValidationError,
} from '@/sdk/domain/errors';
import { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { WaldeStore } from '@/sdk/domain/entities/store';
import type { StoreKey, StoreTable } from '@/sdk/domain/entities/store-definition';
import { StoreDefinitionReader } from '@/sdk/domain/entities/store-definition-reader';
import { WaldeStoreVersion } from '@/sdk/domain/entities/store-version';
import { WaldeHandlerCloud } from '@/sdk/infra/futures/walde-handler-cloud';
import type { IUserPoolAdminEngineFactory } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import {
  LocalFileStoreEngine,
  encodeLocalStoreCompositeKey,
  encodeLocalStoreKey,
  evaluateLocalStoreCondition,
} from '../local-file-store-engine';
import { LocalFileStoreEngineFactory } from '../local-file-store-engine-factory';

/**
 * The store extensions on the local engine of `walde dev`, over a real
 * temporary directory: composite file names, `create`, `update`, `query` on
 * the table and on indexes, transactions, and the data plane above them
 * through `this.cloud()`'s runtime client.
 */

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-local-store-extensions-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

class Invoice20261218 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-12-18';
  static readonly schema = z.strictObject({
    customerId: z.string(),
    invoiceId: z.string(),
    number: z.string(),
    status: z.enum(['issued', 'paid']),
    issuedAt: z.string(),
    total: z.number(),
    paid: z.number(),
  });
}

class InvoicesStore extends WaldeStore {
  static readonly partitionKey = 'customerId';
  static readonly sortKey = 'invoiceId';
  static readonly indexes = {
    byStatus: WaldeStore.index({ partitionKey: 'status', sortKey: 'issuedAt' }),
    byNumber: WaldeStore.index({ partitionKey: 'number', sortKey: WaldeStore.NO_SORT_KEY }),
  };
  static readonly schema = WaldeStore.versions(Invoice20261218);
}

class PaymentsStore extends WaldeStore {
  static readonly partitionKey = 'paymentId';
}

class BalancesStore extends WaldeStore {
  static readonly partitionKey = 'account';
}

const reader = new StoreDefinitionReader();
const invoices = reader.fromClass(InvoicesStore);
const payments = reader.fromClass(PaymentsStore);
const balances = reader.fromClass(BalancesStore);

function factory(): LocalFileStoreEngineFactory {
  return new LocalFileStoreEngineFactory({ root, definitions: [invoices, payments, balances] });
}

function cloud(...permissions: unknown[]): WaldeHandlerCloud {
  const engines = factory();
  return new WaldeHandlerCloud({
    grants: WaldeGrantSet.fromPermissions(permissions, 'InvoicesApi'),
    storeEngineFactory: () => engines,
    userPoolAdminEngineFactory: () => ({}) as IUserPoolAdminEngineFactory,
    filesEngineFactory: (): never => null as never, filesTargetSigner: (): never => null as never, logger: (): never => null as never,
  });
}

function invoice(invoiceId: string, extra: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return { customerId: 'cus_rossi', invoiceId, number: `A-${invoiceId}`, status: 'issued', issuedAt: `2026-12-${invoiceId.slice(-2)}`, total: 100, paid: 0, ...extra };
}

const KEY: StoreKey = { name: 'customerId', value: 'cus_rossi', sort: { name: 'invoiceId', value: '2026-0042' } };

describe('LocalFileStoreEngine with a sort key', () => {
  function engine(): LocalFileStoreEngine {
    return new LocalFileStoreEngine({ directory: path.join(root, 'invoices'), partitionKey: 'customerId', sortKey: 'invoiceId', indexes: invoices.indexes });
  }

  it('names a composite file by both encoded values joined by a plus sign the encoding escapes inside a value', async () => {
    expect(encodeLocalStoreCompositeKey('a+b', 'c d')).toBe('a%2bb+c%20d');
    expect(encodeLocalStoreCompositeKey('a', 'b')).not.toBe(encodeLocalStoreKey('a+b'));
    await engine().put(KEY, { total: 1 });
    expect(fs.readdirSync(path.join(root, 'invoices'))).toEqual(['cus_rossi+2026-0042.json']);
    expect((await engine().get(KEY)).unwrap().value).toEqual({ total: 1, customerId: 'cus_rossi', invoiceId: '2026-0042' });
  });

  it('creates only once: a second create answers exists and leaves the document', async () => {
    const local = engine();
    expect((await local.create(KEY, { total: 1 })).unwrap()).toEqual({ outcome: 'created' });
    expect((await local.create(KEY, { total: 2 })).unwrap()).toEqual({ outcome: 'exists' });
    expect((await local.get(KEY)).unwrap().value).toMatchObject({ total: 1 });
  });

  it('updates with SET and ADD, creating a missing document, and refuses on a failed condition', async () => {
    const local = engine();
    expect((await local.update({ key: KEY, set: { status: 'issued' }, add: { paid: 100 } })).unwrap()).toEqual({ outcome: 'updated' });
    expect((await local.get(KEY)).unwrap().value).toEqual({ customerId: 'cus_rossi', invoiceId: '2026-0042', status: 'issued', paid: 100 });

    const failed = await local.update({ key: KEY, set: { status: 'paid' }, add: {}, when: { kind: 'compare', attribute: 'status', operator: 'eq', value: 'paid' } });
    expect(failed.unwrap()).toEqual({ outcome: 'condition-failed' });

    await local.update({ key: KEY, set: {}, add: { paid: 10n ** 30n } });
    expect((await local.get(KEY)).unwrap().value).toMatchObject({ paid: 10n ** 30n + 100n });
    await local.update({ key: KEY, set: {}, add: { paid: -(10n ** 30n) } });
    expect((await local.get(KEY)).unwrap().value).toMatchObject({ paid: 100 });

    const notNumber = (await local.update({ key: KEY, set: {}, add: { status: 1 } })).unwrapErr();
    expect(notNumber).toBeInstanceOf(WaldeStoreEngineError);
    expect(notNumber.message).toContain('ValidationException');

    const requireExisting = { kind: 'exists' as const, attribute: 'customerId' };
    const missing = { ...KEY, sort: { name: 'invoiceId', value: 'none' } };
    expect((await local.update({ key: missing, set: { status: 'x' }, add: {}, when: requireExisting })).unwrap()).toEqual({ outcome: 'condition-failed' });
    expect((await local.get(missing)).unwrap().isNone()).toBe(true);
  });

  it('queries a partition in sort-key byte order, forward and descending, within a range, paged by limit', async () => {
    const local = engine();
    for (const id of ['2026-0003', '2026-0001', '2026-0002', '2027-0001']) {
      await local.put({ ...KEY, sort: { name: 'invoiceId', value: id } }, {});
    }
    await local.put({ name: 'customerId', value: 'cus_other', sort: { name: 'invoiceId', value: '2026-0001' } }, {});

    const ids = (items: Array<Record<string, unknown>>): unknown[] => items.map((item) => item.invoiceId);
    expect(ids((await local.query({ partitionValue: 'cus_rossi' })).unwrap().items)).toEqual(['2026-0001', '2026-0002', '2026-0003', '2027-0001']);
    expect(ids((await local.query({ partitionValue: 'cus_rossi', descending: true })).unwrap().items)).toEqual(['2027-0001', '2026-0003', '2026-0002', '2026-0001']);
    expect(ids((await local.query({ partitionValue: 'cus_rossi', range: { kind: 'beginsWith', prefix: '2026' } })).unwrap().items)).toHaveLength(3);
    expect(ids((await local.query({ partitionValue: 'cus_rossi', range: { kind: 'between', low: '2026-0002', high: '2026-0003' } })).unwrap().items)).toEqual(['2026-0002', '2026-0003']);
    expect(ids((await local.query({ partitionValue: 'cus_rossi', range: { kind: 'compare', operator: 'gt', value: '2026-0003' } })).unwrap().items)).toEqual(['2027-0001']);

    const first = (await local.query({ partitionValue: 'cus_rossi', limit: 3, descending: true })).unwrap();
    expect(ids(first.items)).toEqual(['2027-0001', '2026-0003', '2026-0002']);
    const second = (await local.query({ partitionValue: 'cus_rossi', limit: 3, descending: true, cursor: first.nextCursor })).unwrap();
    expect(second).toEqual({ items: [{ customerId: 'cus_rossi', invoiceId: '2026-0001' }], nextCursor: '' });
  });

  it('queries an index: only documents carrying its key attributes, ordered by its sort key', async () => {
    const local = engine();
    await local.put({ ...KEY, sort: { name: 'invoiceId', value: 'a' } }, { status: 'issued', issuedAt: '2026-12-02', number: 'N1' });
    await local.put({ ...KEY, sort: { name: 'invoiceId', value: 'b' } }, { status: 'issued', issuedAt: '2026-12-01', number: 'N2' });
    await local.put({ ...KEY, sort: { name: 'invoiceId', value: 'c' } }, { status: 'issued' });
    await local.put({ ...KEY, sort: { name: 'invoiceId', value: 'd' } }, { status: 'paid', issuedAt: '2026-12-03', number: 'N1' });

    const byStatus = (await local.query({ index: 'byStatus', partitionValue: 'issued' })).unwrap().items;
    expect(byStatus.map((item) => item.invoiceId)).toEqual(['b', 'a']);
    const byNumber = (await local.query({ index: 'byNumber', partitionValue: 'N1' })).unwrap().items;
    expect(byNumber.map((item) => item.invoiceId)).toEqual(['a', 'd']);
    expect((await local.query({ index: 'byNothing', partitionValue: 'x' })).unwrapErr()).toBeInstanceOf(WaldeStoreEngineError);
  });
});

describe('evaluateLocalStoreCondition', () => {
  it('compares as DynamoDB does: types must match, strings by bytes, a missing attribute only satisfies notExists and ne', () => {
    const document = { s: 'b', n: 5, big: 10n ** 20n, flag: true };
    const holds = (node: Parameters<typeof evaluateLocalStoreCondition>[0]): boolean => evaluateLocalStoreCondition(node, document);
    expect(holds({ kind: 'compare', attribute: 's', operator: 'gt', value: 'a' })).toBe(true);
    expect(holds({ kind: 'compare', attribute: 'n', operator: 'gt', value: '1' })).toBe(false);
    expect(holds({ kind: 'compare', attribute: 'big', operator: 'gt', value: 5 })).toBe(true);
    expect(holds({ kind: 'compare', attribute: 'n', operator: 'lte', value: 5n })).toBe(true);
    expect(holds({ kind: 'compare', attribute: 'flag', operator: 'eq', value: true })).toBe(true);
    expect(holds({ kind: 'compare', attribute: 'missing', operator: 'ne', value: 1 })).toBe(true);
    expect(holds({ kind: 'compare', attribute: 'missing', operator: 'eq', value: 1 })).toBe(false);
    expect(holds({ kind: 'notExists', attribute: 'missing' })).toBe(true);
    expect(holds({ kind: 'beginsWith', attribute: 's', value: 'b' })).toBe(true);
    expect(holds({ kind: 'and', conditions: [{ kind: 'exists', attribute: 's' }, { kind: 'exists', attribute: 'missing' }] })).toBe(false);
    expect(evaluateLocalStoreCondition({ kind: 'notExists', attribute: 's' }, undefined)).toBe(true);
  });
});

describe('the local transaction engine', () => {
  const PAYMENTS: StoreTable = payments.table;
  const CHART: StoreTable = { resourceKind: 'chart', name: 'italian-gaap', partitionKey: 'pk', sortKey: 'sk', indexes: [] };

  it('commits every operation across tables, internal tables under a dot directory', async () => {
    const transactions = (await factory().transactionEngine()).unwrap();
    const outcome = await transactions.transact([
      { kind: 'create', table: PAYMENTS, key: { name: 'paymentId', value: 'p1' }, attributes: { amount: 1 } },
      { kind: 'update', table: CHART, key: { name: 'pk', value: 'acme', sort: { name: 'sk', value: 'A#1000' } }, set: { name: 'Cash' }, add: { revision: 1 } },
    ]);
    expect(outcome.unwrap()).toEqual({ outcome: 'committed' });
    expect(fs.existsSync(path.join(root, 'payments/p1.json'))).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(root, '.chart/italian-gaap/acme+A%231000.json'), 'utf8'))).toEqual({ pk: 'acme', sk: 'A#1000', name: 'Cash', revision: 1 });
  });

  it('evaluates every condition before writing anything, and answers the reasons aligned with the operations', async () => {
    const engines = factory();
    const transactions = (await engines.transactionEngine()).unwrap();
    await transactions.transact([{ kind: 'create', table: PAYMENTS, key: { name: 'paymentId', value: 'p1' }, attributes: {} }]);

    const outcome = await transactions.transact([
      { kind: 'put', table: PAYMENTS, key: { name: 'paymentId', value: 'p2' }, attributes: {} },
      { kind: 'create', table: PAYMENTS, key: { name: 'paymentId', value: 'p1' }, attributes: {} },
      { kind: 'check', table: PAYMENTS, key: { name: 'paymentId', value: 'p3' }, when: { kind: 'exists', attribute: 'paymentId' } },
      { kind: 'delete', table: PAYMENTS, key: { name: 'paymentId', value: 'p1' } },
    ]);
    expect(outcome.unwrap()).toEqual({ outcome: 'cancelled', reasons: ['none', 'exists', 'condition-failed', 'none'] });
    expect(fs.readdirSync(path.join(root, 'payments'))).toEqual(['p1.json']);
  });

  it('serializes concurrent creates of one document: exactly one is created', async () => {
    const engines = factory();
    const engine = (await engines.engineOf(payments)).unwrap();
    const outcomes = await Promise.all(Array.from({ length: 10 }, () => engine.create({ name: 'paymentId', value: 'race' }, {})));
    expect(outcomes.filter((outcome) => outcome.unwrap().outcome === 'created')).toHaveLength(1);
  });
});

describe('the data plane through this.cloud()', () => {
  it('creates, updates with add and a condition, queries the table and an index, and validates against the current version', async () => {
    const handler = cloud(InvoicesStore.grant().read().write());
    const store = handler.store(InvoicesStore);

    expect((await store.create(invoice('2026-0042') as never).resolve()).unwrap()).toEqual({ outcome: 'created' });
    expect((await store.create(invoice('2026-0042') as never).resolve()).unwrap()).toEqual({ outcome: 'exists' });
    await store.put(invoice('2026-0041') as never).resolve();

    const key = { customerId: 'cus_rossi', invoiceId: '2026-0042' };
    const paid = await store.update(key)
      .add({ paid: 100 })
      .set({ status: 'paid' })
      .when(WaldeStore.where('status').eq('issued').and(WaldeStore.where('paid').lt(100)))
      .resolve();
    expect(paid.unwrap()).toEqual({ outcome: 'updated' });
    expect((await store.update(key).set({ status: 'paid' }).when(WaldeStore.where('status').eq('issued')).resolve()).unwrap()).toEqual({ outcome: 'condition-failed' });
    expect((await store.get(key).resolve()).unwrap().value).toMatchObject({ status: 'paid', paid: 100 });

    const raw = JSON.parse(fs.readFileSync(path.join(root, 'invoices/cus_rossi+2026-0042.json'), 'utf8'));
    expect(raw.schemaVersion).toBe('2026-12-18');

    const refused = (await store.update(key).set({ status: 'void' } as never).resolve()).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeStoreSchemaError);
    expect((await store.update(key).set({ undeclared: 1 } as never).resolve()).unwrapErr()).toBeInstanceOf(WaldeStoreSchemaError);
    expect((await store.update(key).set({ invoiceId: 'x' } as never).resolve()).unwrapErr()).toBeInstanceOf(WaldeValidationError);
    expect((await store.update(key).resolve()).unwrapErr()).toBeInstanceOf(WaldeValidationError);

    const page = (await store.query({ customerId: 'cus_rossi' }).descending().resolve()).unwrap();
    expect(page.items.map((item) => (item as { invoiceId: string }).invoiceId)).toEqual(['2026-0042', '2026-0041']);
    const issued = (await store.index('byStatus').query({ status: 'issued' }).resolve()).unwrap();
    expect(issued.items.map((item) => (item as { invoiceId: string }).invoiceId)).toEqual(['2026-0041']);
  });

  it('refuses bad chains on the spot: an unknown index, a range on an index without a sort key, a limit outside 1 to 1,000, a key without its sort key', () => {
    const store = cloud(InvoicesStore.grant().read().write()).store(InvoicesStore);
    expect(() => store.index('byNothing' as never)).toThrow(/declares no index "byNothing"/);
    expect(() => store.index('byNumber').query({ number: 'A' }).sortKey(WaldeStore.beginsWith('x'))).toThrow(WaldeValidationError);
    expect(() => store.query({ customerId: 'c' }).limit(1001)).toThrow(WaldeValidationError);
    expect(() => store.query({ customerId: 'c' }).limit(0)).toThrow(WaldeValidationError);
    expect(() => store.query({ invoiceId: 'c' } as never)).toThrow(WaldeValidationError);
    expect(() => store.get({ customerId: 'c' } as never)).toThrow(/"invoiceId"/);
    expect(() => store.put({ customerId: 'c', total: 1 } as never)).toThrow(WaldeValidationError);
  });

  it('guards each new operation with its capability before any engine', async () => {
    const readOnly = cloud(InvoicesStore.grant().read()).store(InvoicesStore);
    const key = { customerId: 'c', invoiceId: 'i' };
    expect((await readOnly.update(key).add({ paid: 1 }).resolve()).unwrapErr()).toBeInstanceOf(WaldeStoreAccessError);
    expect((await readOnly.create(invoice('2026-0001') as never).resolve()).unwrapErr()).toBeInstanceOf(WaldeStoreAccessError);
    expect(fs.existsSync(path.join(root, 'invoices'))).toBe(false);

    const writeOnly = cloud(InvoicesStore.grant().write()).store(InvoicesStore);
    expect((await writeOnly.query({ customerId: 'c' }).resolve()).unwrapErr()).toBeInstanceOf(WaldeStoreAccessError);
    expect((await writeOnly.index('byStatus').query({ status: 'issued' }).resolve()).unwrapErr()).toBeInstanceOf(WaldeStoreAccessError);
  });

  it('runs a transaction across two stores, all or nothing, with reasons aligned to the operations', async () => {
    const handler = cloud(InvoicesStore.grant().read().write(), PaymentsStore.grant().write(), BalancesStore.grant().read().write());
    await handler.store(InvoicesStore).put(invoice('2026-0042') as never).resolve();

    const pay = (): Promise<unknown> => handler.transaction((tx) => [
      tx.store(InvoicesStore).update({ customerId: 'cus_rossi', invoiceId: '2026-0042' }).set({ status: 'paid' }).add({ paid: 100 }).when(WaldeStore.where('status').eq('issued')),
      tx.store(PaymentsStore).create({ paymentId: 'pay_981', amount: 100 }),
      tx.store(BalancesStore).update({ account: 'revenue' }).add({ net: 100n }),
    ]).resolve();

    expect(((await pay()) as { unwrap(): unknown }).unwrap()).toEqual({ outcome: 'committed' });
    expect(((await pay()) as { unwrap(): unknown }).unwrap()).toEqual({ outcome: 'cancelled', reasons: ['condition-failed', 'exists', 'none'] });
    expect((await handler.store(BalancesStore).get({ account: 'revenue' }).resolve()).unwrap().value).toEqual({ account: 'revenue', net: 100 });
  });

  it('refuses a transaction before any write: a missing grant, two operations on one document, an empty list, a check without a condition', async () => {
    const handler = cloud(InvoicesStore.grant().read(), PaymentsStore.grant().write());
    const refused = await handler.transaction((tx) => [tx.store(InvoicesStore).update({ customerId: 'c', invoiceId: 'i' }).set({ status: 'paid' })]).resolve();
    expect(refused.unwrapErr()).toBeInstanceOf(WaldeStoreAccessError);

    const twice = await handler.transaction((tx) => [
      tx.store(PaymentsStore).create({ paymentId: 'p' }),
      tx.store(PaymentsStore).delete({ paymentId: 'p' }),
    ]).resolve();
    expect(twice.unwrapErr()).toBeInstanceOf(WaldeValidationError);
    expect(twice.unwrapErr().message).toContain('operations 1 and 2');

    expect((await handler.transaction(() => []).resolve()).unwrapErr().message).toContain('1 to 100 operations');
    const unchecked = await handler.transaction((tx) => [tx.store(InvoicesStore).check({ customerId: 'c', invoiceId: 'i' })] as never).resolve();
    expect(unchecked.unwrapErr()).toBeInstanceOf(WaldeValidationError);
    expect(fs.existsSync(path.join(root, 'payments'))).toBe(false);
  });
});
