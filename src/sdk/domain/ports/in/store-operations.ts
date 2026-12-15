import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreDocument, WaldeStoreClass } from '@/sdk/domain/entities/store';

/**
 * The key of a store: a record with the one property the partition key
 * names. A store that declares its partition key with a string literal keys
 * its documents by that literal, so a call with another property name does
 * not compile; a store declared without a literal accepts any one property,
 * and the run-time key validation covers it.
 */
export type StoreKeyOf<TStoreClass extends WaldeStoreClass> = Record<TStoreClass['partitionKey'], string>;

/**
 * What a `put` document must carry for its key: the partition key attribute,
 * typed as a string, when the store declares the key with a literal. A
 * store declared without a literal names no single attribute, so nothing is
 * required at compile time and the eager key validation covers it.
 */
export type StorePutKeyOf<TStoreClass extends WaldeStoreClass> = string extends TStoreClass['partitionKey']
  ? unknown
  : Record<TStoreClass['partitionKey'], string>;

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

/**
 * The four operations a store exposes on `this.cloud().store(...)`:
 * `put`, `get`, `delete`, and `scan`.
 */
export interface WaldeStoreOperations<TStoreClass extends WaldeStoreClass> {
  put(document: StoreDocumentOf<TStoreClass> & StorePutKeyOf<TStoreClass>): {
    resolve(): Promise<Result<void, WaldeError>>;
  };
  get(key: StoreKeyOf<TStoreClass>): {
    resolve(): Promise<Result<Option<StoreDocumentOf<TStoreClass>>, WaldeError>>;
  };
  delete(key: StoreKeyOf<TStoreClass>): {
    resolve(): Promise<Result<void, WaldeError>>;
  };
  scan(): WaldeStoreScanOperation<StoreDocumentOf<TStoreClass>>;
}
