import { describe, expect, it } from 'vitest';

import { err, ok } from '@/std';
import type { Result } from '@/std';
import { WaldeConfigurationError, WaldeStoreAccessError, WaldeStoreContentionError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { WaldeStore } from '@/sdk/domain/entities/store';
import { StoreDefinitionReader } from '@/sdk/domain/entities/store-definition-reader';
import { STORE_TRANSACTION_RETRY, storeTransactionBackoffMs } from '@/sdk/domain/entities/store-transaction-retry';
import type {
  IStoreEngine,
  IStoreEngineFactory,
  IStoreTransactionEngine,
  StoreTransactionEngineOutcome,
  StoreTransactionOperation,
} from '@/sdk/domain/ports/out/store-engine';
import { RunStoreTransaction, transactStoreOperationsWithRetry } from '../store/run-store-transaction';

/**
 * The transaction interactor over a fake transaction engine: the retry on
 * conflicts with its budget and backoff, the mapping of the reasons, and
 * the refusals before any engine call.
 */

class FakeTransactionEngine implements IStoreTransactionEngine {
  readonly calls: StoreTransactionOperation[][] = [];
  constructor(private readonly answers: Array<Result<StoreTransactionEngineOutcome, WaldeError>>) {}

  async transact(operations: readonly StoreTransactionOperation[]): Promise<Result<StoreTransactionEngineOutcome, WaldeError>> {
    this.calls.push([...operations]);
    return this.answers[Math.min(this.calls.length - 1, this.answers.length - 1)];
  }

  async read(): Promise<Result<never[], WaldeError>> {
    return ok([]);
  }
}

function factoryOver(engine: IStoreTransactionEngine): IStoreEngineFactory {
  return {
    engineOf: async (): Promise<Result<IStoreEngine, WaldeError>> => err(new WaldeConfigurationError('no single engine in this test')),
    transactionEngine: async (): Promise<Result<IStoreTransactionEngine, WaldeError>> => ok(engine),
  };
}

class OrdersStore extends WaldeStore {
  static readonly partitionKey = 'orderId';
}

class StockStore extends WaldeStore {
  static readonly partitionKey = 'sku';
}

const orders = new StoreDefinitionReader().fromClass(OrdersStore);
const stock = new StoreDefinitionReader().fromClass(StockStore);

const CONFLICT: Result<StoreTransactionEngineOutcome, WaldeError> = ok({ outcome: 'cancelled', reasons: ['none', 'conflict'] });
const COMMITTED: Result<StoreTransactionEngineOutcome, WaldeError> = ok({ outcome: 'committed' });

function run(engine: IStoreTransactionEngine, sleeps: number[] = [], grants = [OrdersStore.grant().write(), StockStore.grant().read().write()]): RunStoreTransaction {
  return new RunStoreTransaction({
    engineFactory: factoryOver(engine),
    grants: WaldeGrantSet.fromPermissions(grants, 'OrdersApi'),
    sleep: async (milliseconds): Promise<void> => {
      sleeps.push(milliseconds);
    },
    random: () => 0.5,
  });
}

const PLACE_ORDER = [
  { kind: 'create' as const, definition: orders, document: { orderId: 'o1', sku: 'sku-1' } },
  { kind: 'update' as const, definition: stock, key: { name: 'sku', value: 'sku-1' }, set: {}, add: { reserved: 1 }, when: WaldeStore.where('available').gt(0).node },
];

describe('STORE_TRANSACTION_RETRY', () => {
  it('is eight attempts with full jitter from 25 ms, capped at 1 s', () => {
    expect(STORE_TRANSACTION_RETRY).toEqual({ attempts: 8, baseMs: 25, capMs: 1000 });
    expect([0, 1, 2, 3, 4, 5, 6].map((attempt) => storeTransactionBackoffMs(STORE_TRANSACTION_RETRY, attempt, () => 0.999999))).toEqual([24, 49, 99, 199, 399, 799, 999]);
    expect(storeTransactionBackoffMs(STORE_TRANSACTION_RETRY, 3, () => 0)).toBe(0);
  });
});

describe('RunStoreTransaction', () => {
  it('commits and sends the validated operations in order, the document carrying its key', async () => {
    const engine = new FakeTransactionEngine([COMMITTED]);
    expect((await run(engine).execute(PLACE_ORDER)).unwrap()).toEqual({ outcome: 'committed' });
    expect(engine.calls[0]).toEqual([
      { kind: 'create', table: orders.table, key: { name: 'orderId', value: 'o1' }, attributes: { orderId: 'o1', sku: 'sku-1' } },
      { kind: 'update', table: stock.table, key: { name: 'sku', value: 'sku-1' }, set: {}, add: { reserved: 1 }, when: { kind: 'compare', attribute: 'available', operator: 'gt', value: 0 } },
    ]);
  });

  it('retries a conflict with backoff and answers the commit that follows', async () => {
    const engine = new FakeTransactionEngine([CONFLICT, CONFLICT, COMMITTED]);
    const sleeps: number[] = [];
    expect((await run(engine, sleeps).execute(PLACE_ORDER)).unwrap()).toEqual({ outcome: 'committed' });
    expect(engine.calls).toHaveLength(3);
    expect(sleeps).toEqual([12, 25]);
  });

  it('answers WaldeStoreContentionError after eight conflicting attempts, having waited seven times', async () => {
    const engine = new FakeTransactionEngine([CONFLICT]);
    const sleeps: number[] = [];
    const error = (await run(engine, sleeps).execute(PLACE_ORDER)).unwrapErr();
    expect(error).toBeInstanceOf(WaldeStoreContentionError);
    expect(error.details).toMatchObject({ attempts: 8, stores: ['orders', 'stock'] });
    expect(engine.calls).toHaveLength(8);
    expect(sleeps).toHaveLength(7);
  });

  it('answers a cancellation without conflict at once, with the reasons aligned', async () => {
    const engine = new FakeTransactionEngine([ok({ outcome: 'cancelled', reasons: ['exists', 'condition-failed'] })]);
    expect((await run(engine).execute(PLACE_ORDER)).unwrap()).toEqual({ outcome: 'cancelled', reasons: ['exists', 'condition-failed'] });
    expect(engine.calls).toHaveLength(1);
  });

  it('answers an engine error without retrying', async () => {
    const engine = new FakeTransactionEngine([err(new WaldeConfigurationError('boom'))]);
    expect((await run(engine).execute(PLACE_ORDER)).unwrapErr().message).toBe('boom');
    expect(engine.calls).toHaveLength(1);
  });

  it('refuses before any engine call: a missing capability, two operations on one document, a bad count', async () => {
    const engine = new FakeTransactionEngine([COMMITTED]);
    const readOnly = run(engine, [], [OrdersStore.grant().write(), StockStore.grant().read()]);
    expect((await readOnly.execute(PLACE_ORDER)).unwrapErr()).toBeInstanceOf(WaldeStoreAccessError);

    const twice = await run(engine).execute([
      ...PLACE_ORDER,
      { kind: 'check', definition: stock, key: { name: 'sku', value: 'sku-1' }, when: WaldeStore.where('sku').exists().node },
    ]);
    expect(twice.unwrapErr().message).toContain('operations 2 and 3');

    expect((await run(engine).execute([])).isErr()).toBe(true);
    const tooMany = Array.from({ length: 101 }, (_, index) => ({ kind: 'delete' as const, definition: orders, key: { name: 'orderId', value: `o${index}` } }));
    expect((await run(engine).execute(tooMany)).unwrapErr().message).toContain('1 to 100 operations');
    expect(engine.calls).toHaveLength(0);
  });

  it('refuses documents over 4 MB together', async () => {
    const engine = new FakeTransactionEngine([COMMITTED]);
    const blob = 'x'.repeat(350 * 1024);
    const big = Array.from({ length: 12 }, (_, index) => ({ kind: 'put' as const, definition: orders, document: { orderId: `o${index}`, blob } }));
    expect((await run(engine).execute(big)).unwrapErr().message).toContain('at most 4194304 bytes');
  });
});

describe('transactStoreOperationsWithRetry', () => {
  it('is the retry loop module kinds built on stores share, without a grant set', async () => {
    const engine = new FakeTransactionEngine([CONFLICT, COMMITTED]);
    const outcome = await transactStoreOperationsWithRetry(engine, [{ kind: 'delete', table: orders.table, key: { name: 'orderId', value: 'o' } }], { sleep: async () => undefined });
    expect(outcome.unwrap()).toEqual({ outcome: 'committed' });
  });
});
