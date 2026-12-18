import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreDocument, WaldeStoreClass } from '@/sdk/domain/entities/store';
import type { WaldeStoreCondition, WaldeStoreSortKeyRange } from '@/sdk/domain/entities/store-condition';
import type { WaldeStoreIndex } from '@/sdk/domain/entities/store-index';

/** Why a cancelled transaction failed, aligned with its operations. */
export type StoreTransactionReason = 'none' | 'condition-failed' | 'exists';

/** What a transaction did: it committed every operation, or none, with the reasons. */
export type StoreTransactionOutcome =
  | { outcome: 'committed' }
  | { outcome: 'cancelled'; reasons: StoreTransactionReason[] };

/**
 * The sort key attribute of a store that declares it with a string literal,
 * or `never`: a store without a sort key (the `NO_SORT_KEY` default) or one
 * declared without a literal.
 */
export type StoreSortKeyOf<TStoreClass extends WaldeStoreClass> = TStoreClass['sortKey'] extends string
  ? string extends TStoreClass['sortKey']
    ? never
    : TStoreClass['sortKey']
  : never;

/**
 * The partition of a store a query reads: a record with the one property
 * the partition key names.
 */
export type StorePartitionOf<TStoreClass extends WaldeStoreClass> = Record<TStoreClass['partitionKey'], string>;

/**
 * The key of a store: a record with the property the partition key names
 * and, on a store whose sort key is a literal, the property the sort key
 * names. A store that declares its keys with string literals keys its
 * documents by them, so a call with another property name does not
 * compile; a store declared without literals accepts any properties, and
 * the run-time key validation covers it.
 */
export type StoreKeyOf<TStoreClass extends WaldeStoreClass> = [StoreSortKeyOf<TStoreClass>] extends [never]
  ? Record<TStoreClass['partitionKey'], string>
  : Record<TStoreClass['partitionKey'], string> & Record<StoreSortKeyOf<TStoreClass>, string>;

/**
 * What a `put` or `create` document must carry for its key: the key
 * attributes, typed as strings, when the store declares the partition key
 * with a literal. A store declared without a literal names no single
 * attribute, so nothing is required at compile time and the eager key
 * validation covers it.
 */
export type StorePutKeyOf<TStoreClass extends WaldeStoreClass> = string extends TStoreClass['partitionKey']
  ? unknown
  : StoreKeyOf<TStoreClass>;

/** The names of a store's indexes: any string while the store declares them without literals. */
export type StoreIndexNameOf<TStoreClass extends WaldeStoreClass> = keyof TStoreClass['indexes'] & string;

/** The partition of an index a query reads: a record with the one property the index's partition key names. */
export type StoreIndexPartitionOf<TStoreClass extends WaldeStoreClass, TIndex extends string> =
  TStoreClass['indexes'][TIndex] extends WaldeStoreIndex<infer TPartitionKey, infer _TSortKey>
    ? Record<TPartitionKey, string>
    : Record<string, string>;

/**
 * The document type of a store: its current schema version's, or an open
 * record while it declares none.
 */
export type StoreDocumentOf<TStoreClass extends WaldeStoreClass> = StoreDocument<TStoreClass>;

/**
 * One page of a scan: the documents, in the current document type, and the
 * cursor of the next page.
 */
export interface StorePage<TDocument = unknown> {
  items: TDocument[];
  /** The cursor the next page resumes from; the empty string on the last page. */
  nextCursor: string;
}

/**
 * The scan operation chain exposed by a store on `this.cloud().store(...)`.
 */
export interface WaldeStoreScanOperation<TDocument> {
  limit(limit: number): WaldeStoreScanOperation<TDocument>;
  cursor(cursor: string): WaldeStoreScanOperation<TDocument>;
  resolve(): Promise<Result<StorePage<TDocument>, WaldeError>>;
}

/** What a `create` found: it wrote the document, or a document with its key existed and was left as it was. */
export interface StoreCreateOutcome {
  outcome: 'created' | 'exists';
}

/** What an `update` did: applied, or refused because its `.when()` condition failed. */
export interface StoreUpdateOutcome {
  outcome: 'updated' | 'condition-failed';
}

/** The attributes an update sets: top-level attributes of the document type. */
export type StoreUpdateSetOf<TDocument> = Partial<TDocument>;

/** The numbers an update adds: top-level attributes of the document type, as numbers or bigints. */
export type StoreUpdateAddOf<TDocument> = Partial<Record<keyof TDocument & string, number | bigint>>;

/**
 * The update chain of `store.update(key)`: `add` numbers, `set`
 * attributes, a `when` condition, then `resolve`.
 */
export interface WaldeStoreUpdateOperation<TDocument> {
  add(values: StoreUpdateAddOf<TDocument>): WaldeStoreUpdateOperation<TDocument>;
  set(values: StoreUpdateSetOf<TDocument>): WaldeStoreUpdateOperation<TDocument>;
  when(condition: WaldeStoreCondition): WaldeStoreUpdateOperation<TDocument>;
  resolve(): Promise<Result<StoreUpdateOutcome, WaldeError>>;
}

/**
 * The query chain of `store.query(partition)` and
 * `store.index(name).query(partition)`: a sort-key range, the order, the
 * page bounds, then `resolve` for one page.
 */
export interface WaldeStoreQueryOperation<TDocument> {
  sortKey(range: WaldeStoreSortKeyRange): WaldeStoreQueryOperation<TDocument>;
  descending(): WaldeStoreQueryOperation<TDocument>;
  limit(limit: number): WaldeStoreQueryOperation<TDocument>;
  cursor(cursor: string): WaldeStoreQueryOperation<TDocument>;
  resolve(): Promise<Result<StorePage<TDocument>, WaldeError>>;
}

/** One index of a store, reached through `store.index(name)`. */
export interface WaldeStoreIndexOperations<TStoreClass extends WaldeStoreClass, TIndex extends string> {
  query(partition: StoreIndexPartitionOf<TStoreClass, TIndex>): WaldeStoreQueryOperation<StoreDocumentOf<TStoreClass>>;
}

/**
 * The operations a store exposes on `this.cloud().store(...)`: `put`,
 * `create`, `get`, `delete`, `update`, `scan`, `query`, and `index`.
 */
export interface WaldeStoreOperations<TStoreClass extends WaldeStoreClass> {
  put(document: StoreDocumentOf<TStoreClass> & StorePutKeyOf<TStoreClass>): {
    resolve(): Promise<Result<void, WaldeError>>;
  };
  create(document: StoreDocumentOf<TStoreClass> & StorePutKeyOf<TStoreClass>): {
    resolve(): Promise<Result<StoreCreateOutcome, WaldeError>>;
  };
  update(key: StoreKeyOf<TStoreClass>): WaldeStoreUpdateOperation<StoreDocumentOf<TStoreClass>>;
  query(partition: StorePartitionOf<TStoreClass>): WaldeStoreQueryOperation<StoreDocumentOf<TStoreClass>>;
  index<TIndex extends StoreIndexNameOf<TStoreClass>>(name: TIndex): WaldeStoreIndexOperations<TStoreClass, TIndex>;
  get(key: StoreKeyOf<TStoreClass>): {
    resolve(): Promise<Result<Option<StoreDocumentOf<TStoreClass>>, WaldeError>>;
  };
  delete(key: StoreKeyOf<TStoreClass>): {
    resolve(): Promise<Result<void, WaldeError>>;
  };
  scan(): WaldeStoreScanOperation<StoreDocumentOf<TStoreClass>>;
}

declare const WALDE_STORE_TRANSACTION_OPERATION: unique symbol;

/**
 * One operation of a transaction, built inside `this.cloud().transaction`'s
 * callback by `tx.store(Store)`. Opaque: the callback returns the list.
 */
export interface WaldeStoreTransactionOperation {
  readonly [WALDE_STORE_TRANSACTION_OPERATION]: true;
}

/** A transaction update: the operation itself, with the chain that sets, adds and conditions it. */
export interface WaldeStoreTransactionUpdate<TDocument> extends WaldeStoreTransactionOperation {
  add(values: StoreUpdateAddOf<TDocument>): WaldeStoreTransactionUpdate<TDocument>;
  set(values: StoreUpdateSetOf<TDocument>): WaldeStoreTransactionUpdate<TDocument>;
  when(condition: WaldeStoreCondition): WaldeStoreTransactionUpdate<TDocument>;
}

/** A transaction check: an operation once its condition is given. */
export interface WaldeStoreTransactionCheck {
  when(condition: WaldeStoreCondition): WaldeStoreTransactionOperation;
}

/**
 * The operations one store offers inside a transaction: `create`, `put`,
 * `update` and `delete` (write), and `check` (read), which writes nothing
 * and only requires its condition to hold.
 */
export interface WaldeStoreTransactionOperations<TStoreClass extends WaldeStoreClass> {
  create(document: StoreDocumentOf<TStoreClass> & StorePutKeyOf<TStoreClass>): WaldeStoreTransactionOperation;
  put(document: StoreDocumentOf<TStoreClass> & StorePutKeyOf<TStoreClass>): WaldeStoreTransactionOperation;
  update(key: StoreKeyOf<TStoreClass>): WaldeStoreTransactionUpdate<StoreDocumentOf<TStoreClass>>;
  delete(key: StoreKeyOf<TStoreClass>): WaldeStoreTransactionOperation;
  check(key: StoreKeyOf<TStoreClass>): WaldeStoreTransactionCheck;
}

/** The future `this.cloud().transaction(...)` returns. */
export interface WaldeStoreTransactionFuture {
  resolve(): Promise<Result<StoreTransactionOutcome, WaldeError>>;
}
