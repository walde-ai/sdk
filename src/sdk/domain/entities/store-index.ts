/**
 * The marker a store's or an index's `sortKey` carries when it has none. A
 * symbol, so it can never be confused with an attribute name.
 */
export const STORE_NO_SORT_KEY: unique symbol = Symbol('WaldeStore.NO_SORT_KEY');

/** The type of a sort key setting: an attribute name, or the `NO_SORT_KEY` marker. */
export type WaldeStoreSortKeySetting = string | typeof STORE_NO_SORT_KEY;

/** The most indexes one store declares. */
export const STORE_MAX_INDEXES = 5;

/** An index name: a lowercase letter, then letters or digits, one to thirty-two characters in all. */
export const STORE_INDEX_NAME_PATTERN = /^[a-z][a-zA-Z0-9]{0,31}$/;

export interface WaldeStoreIndexParams<TPartitionKey extends string, TSortKey extends WaldeStoreSortKeySetting> {
  readonly partitionKey: TPartitionKey;
  readonly sortKey?: TSortKey;
}

/**
 * `WaldeStoreIndex`, one global secondary index a store declares in its
 * `indexes` setting through `WaldeStore.index(...)`. It names the attribute
 * the index partitions documents by and, optionally, the attribute it sorts
 * them by. Every index projects every attribute. A document that lacks one of
 * the index's key attributes is absent from the index. The instance is
 * frozen; the store reader validates the attribute names.
 */
export class WaldeStoreIndex<
  TPartitionKey extends string = string,
  TSortKey extends WaldeStoreSortKeySetting = WaldeStoreSortKeySetting,
> {
  public readonly partitionKey: TPartitionKey;
  public readonly sortKey: TSortKey;

  constructor(params: WaldeStoreIndexParams<TPartitionKey, TSortKey>) {
    this.partitionKey = params.partitionKey;
    this.sortKey = (params.sortKey ?? STORE_NO_SORT_KEY) as TSortKey;
    Object.freeze(this);
  }
}
