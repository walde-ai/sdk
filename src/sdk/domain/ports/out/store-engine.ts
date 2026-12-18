import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreConditionNode, StoreSortKeyRangeNode } from '@/sdk/domain/entities/store-condition';
import type {
  StoreAddValue,
  StoreAttributes,
  StoreKey,
  StoreTable,
} from '@/sdk/domain/entities/store-definition';

/**
 * One scan call as the engine port takes it: the most items a page may hold,
 * or none for a page bounded by the page size alone, and the cursor a
 * previous page returned, or none to start at the beginning.
 */
export interface StoreEngineScan {
  limit?: number;
  cursor?: string;
}

/**
 * One page of a scan or a query: the items' attributes and the cursor the
 * next page resumes from, the empty string on the last page.
 */
export interface StoreEnginePage {
  items: StoreAttributes[];
  nextCursor: string;
}

/** What a `create` found: it wrote the document, or one with its key existed and was left as it was. */
export interface StoreEngineCreateOutcome {
  outcome: 'created' | 'exists';
}

/**
 * One update as the engine port takes it: the key, the attributes to set,
 * the numbers to add (a missing attribute starts at zero), and the condition
 * the stored document must meet, if any. A missing document is created
 * unless the condition requires it to exist.
 */
export interface StoreEngineUpdate {
  key: StoreKey;
  set: StoreAttributes;
  add: Readonly<Record<string, StoreAddValue>>;
  when?: StoreConditionNode;
}

/** What an `update` did: applied, or refused because its condition failed. */
export interface StoreEngineUpdateOutcome {
  outcome: 'updated' | 'condition-failed';
}

/** How a `get` reads: `consistent` asks for a strongly consistent read (the local engine always is). */
export interface StoreEngineGetOptions {
  consistent?: boolean;
}

/**
 * One query as the engine port takes it: the index to read, or none for the
 * table, the partition key value, the sort-key range, the order, and the
 * page bounds. A table query reads strongly; an index query eventually.
 */
export interface StoreEngineQuery {
  index?: string;
  partitionValue: string;
  range?: StoreSortKeyRangeNode;
  descending?: boolean;
  limit?: number;
  cursor?: string;
}

/**
 * The engine port: the operations a store's documents go through, in plain
 * data. A key is the partition key attribute and value, with the sort key
 * beside them on a table that has one; a document is a map of attribute
 * names to values. `put` replaces the document that carries the same key,
 * `create` never does, `get` answers the document or its absence, `delete`
 * succeeds on a missing key, `update` sets and adds attributes under a
 * condition, `scan` answers one page in unspecified order and `query` one
 * page of a partition in sort-key order. No schema logic lives below this
 * port, which is what lets two engines share one validation layer.
 */
export interface IStoreEngine {
  put(key: StoreKey, attributes: StoreAttributes): Promise<Result<void, WaldeError>>;
  create(key: StoreKey, attributes: StoreAttributes): Promise<Result<StoreEngineCreateOutcome, WaldeError>>;
  get(key: StoreKey, options?: StoreEngineGetOptions): Promise<Result<Option<StoreAttributes>, WaldeError>>;
  delete(key: StoreKey): Promise<Result<void, WaldeError>>;
  update(input: StoreEngineUpdate): Promise<Result<StoreEngineUpdateOutcome, WaldeError>>;
  scan(input: StoreEngineScan): Promise<Result<StoreEnginePage, WaldeError>>;
  query(input: StoreEngineQuery): Promise<Result<StoreEnginePage, WaldeError>>;
}

/**
 * One operation of a transaction, in plain data, carrying the table it
 * targets: `create` (never overwrites), `put` (replaces), `update`,
 * `delete`, and `check`, which writes nothing and only requires its
 * condition to hold.
 */
export type StoreTransactionOperation =
  | { readonly kind: 'create'; readonly table: StoreTable; readonly key: StoreKey; readonly attributes: StoreAttributes }
  | { readonly kind: 'put'; readonly table: StoreTable; readonly key: StoreKey; readonly attributes: StoreAttributes }
  | {
    readonly kind: 'update';
    readonly table: StoreTable;
    readonly key: StoreKey;
    readonly set: StoreAttributes;
    readonly add: Readonly<Record<string, StoreAddValue>>;
    readonly when?: StoreConditionNode;
  }
  | { readonly kind: 'delete'; readonly table: StoreTable; readonly key: StoreKey }
  | { readonly kind: 'check'; readonly table: StoreTable; readonly key: StoreKey; readonly when: StoreConditionNode };

/**
 * Why an engine cancelled one operation of a transaction, position by
 * position: `none` for an operation that did not cause it, `exists` for a
 * `create` whose document existed, `condition-failed` for a failed
 * condition, and `conflict` for an item another transaction in flight held.
 * Only the data plane sees `conflict`: it retries, and a transaction it
 * returns never carries one.
 */
export type StoreTransactionEngineReason = 'none' | 'condition-failed' | 'exists' | 'conflict';

export type StoreTransactionEngineOutcome =
  | { outcome: 'committed' }
  | { outcome: 'cancelled'; reasons: StoreTransactionEngineReason[] };

/** One document a transactional read fetches: its table and its key. */
export interface StoreTransactionRead {
  readonly table: StoreTable;
  readonly key: StoreKey;
}

/**
 * The transaction port: commits every operation of a list or none, the
 * operations targeting distinct documents of any tables of the site.
 * `read` fetches up to 100 documents as one serializable snapshot
 * (`TransactGetItems`), answering each document or its absence in the
 * order asked. It is internal: module kinds built on stores (the ledger's
 * trial balance) use it, and the store's public surface does not expose it.
 */
export interface IStoreTransactionEngine {
  transact(operations: readonly StoreTransactionOperation[]): Promise<Result<StoreTransactionEngineOutcome, WaldeError>>;
  read(reads: readonly StoreTransactionRead[]): Promise<Result<Option<StoreAttributes>[], WaldeError>>;
}

/**
 * The port that resolves the engine of a table: in a Lambda the table's
 * engine, under `walde dev` the local one, and the transaction engine over
 * every table. A factory may refuse a table — a store the environment does
 * not know, a missing site id — and answers with the configuration error
 * that says why.
 */
export interface IStoreEngineFactory {
  engineOf(table: StoreTable): Promise<Result<IStoreEngine, WaldeError>>;
  transactionEngine(): Promise<Result<IStoreTransactionEngine, WaldeError>>;
}
