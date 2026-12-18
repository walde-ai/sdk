import type { WaldeStoreVersionClass, WaldeStoreVersionDocument } from './store-version';
import { WaldeStoreVersion } from './store-version';
import { assertWaldeStoreVersionChain } from './store-version';
import { WaldeStoreGrant } from './store-grant';
import { STORE_NO_SORT_KEY, WaldeStoreIndex } from './store-index';
import type { WaldeStoreIndexParams, WaldeStoreSortKeySetting } from './store-index';
import {
  WaldeStoreConditionBuilder,
  sortKeyBeginsWith,
  sortKeyBetween,
  sortKeyCompare,
} from './store-condition';
import type { WaldeStoreSortKeyRange } from './store-condition';

/**
 * The static side of any store class, typed widely: the constructor type
 * `this.cloud().store(...)` and `WaldeStore.grant()` accept.
 */
export type WaldeStoreClass = typeof WaldeStore;

/**
 * The `schema` setting of a store: the `ANY` marker, or the list of version
 * classes `WaldeStore.versions(...)` builds, latest first.
 */
export type WaldeStoreSchemaSetting = typeof WaldeStore.ANY | readonly WaldeStoreVersionClass[];

type WaldeStoreCurrentDocument<TSchema> = TSchema extends readonly [infer TCurrent, ...unknown[]]
  ? TCurrent extends WaldeStoreVersionClass
    ? WaldeStoreVersionDocument<TCurrent>
    : never
  : never;

/**
 * The document type of a version class or of a store — sugar for zod's
 * output type. `StoreDocument<typeof Lead20261101>` is the document type of
 * that version class; `StoreDocument<typeof LeadsStore>` is the current
 * document type of the store (`Record<string, unknown>` while the store
 * declares no schema).
 */
export type StoreDocument<T> = T extends { readonly partitionKey: string }
  ? T extends { readonly schema: infer TSchema }
    ? [WaldeStoreCurrentDocument<TSchema>] extends [never]
      ? Record<string, unknown>
      : WaldeStoreCurrentDocument<TSchema>
    : never
  : T extends { readonly schema: unknown }
    ? WaldeStoreVersionDocument<T>
    : never;

type PreviousElement<T extends readonly unknown[]> = [T[0], ...T];

/**
 * The chain check of `WaldeStore.versions(...)`: every class after the first
 * must carry a static `upgrade` from its own document type to the document
 * type of the class directly above it. The parameter of `upgrade` is
 * annotated by the developer; its return type is inferred and checked here.
 */
type WaldeStoreVersionChain<T extends readonly WaldeStoreVersionClass[]> = {
  [K in keyof T]: K extends '0'
    ? T[K]
    : K extends `${number}`
      ? T[K] & {
          upgrade: (document: WaldeStoreVersionDocument<T[K]>) => WaldeStoreVersionDocument<PreviousElement<T>[K & keyof PreviousElement<T>]>;
        }
      : T[K];
};

/**
 * `WaldeStore`, the base class of every store a project declares.
 *
 * A store is one file under `dev/cloud/src/stores` exporting one class that
 * extends this one. The five settings are static readonly members typed
 * widely and initialized with safe defaults: an empty subclass keeps
 * termination protection, keys documents by `id` alone, declares no index
 * and accepts any document. A
 * subclass overrides a setting by declaring it again; a literal initializer
 * keeps its literal type, which is what lets a key be typed by the partition
 * key's name.
 */
export class WaldeStore {
  /**
   * The constants a store's settings accept. Each carries its literal type,
   * so a subclass that redeclares a setting with one keeps the literal.
   */
  static readonly TERMINATION_PROTECTION_ENABLED: true = true;
  static readonly TERMINATION_PROTECTION_DISABLED: false = false;

  /**
   * The marker a store's `schema` setting carries while it validates
   * nothing. A symbol, so it can never be confused with a version list.
   */
  static readonly ANY: unique symbol = Symbol('WaldeStore.ANY');

  /**
   * The marker a store's `sortKey`, or an index's, carries when it has none:
   * the default of both.
   */
  static readonly NO_SORT_KEY: typeof STORE_NO_SORT_KEY = STORE_NO_SORT_KEY;

  static readonly partitionKey: string = 'id';
  /**
   * The attribute that sorts the documents of one partition, chosen when the
   * store is created and never changed afterwards. With a sort key, a key
   * carries both attributes and `query` reads ranges of a partition.
   */
  static readonly sortKey: WaldeStoreSortKeySetting = WaldeStore.NO_SORT_KEY;
  /**
   * The global secondary indexes, by name: at most five, each built with
   * `WaldeStore.index(...)`. An index is queried eventually consistently.
   */
  static readonly indexes: Readonly<Record<string, WaldeStoreIndex>> = Object.freeze({});
  static readonly terminationProtection: boolean = WaldeStore.TERMINATION_PROTECTION_ENABLED;
  static readonly schema: WaldeStoreSchemaSetting = WaldeStore.ANY;

  /**
   * Declare one index for the `indexes` setting: the attribute it partitions
   * documents by and the attribute it sorts them by, or `NO_SORT_KEY`.
   */
  static index<TPartitionKey extends string, TSortKey extends WaldeStoreSortKeySetting = typeof STORE_NO_SORT_KEY>(
    params: WaldeStoreIndexParams<TPartitionKey, TSortKey>,
  ): WaldeStoreIndex<TPartitionKey, TSortKey> {
    return new WaldeStoreIndex<TPartitionKey, TSortKey>(params);
  }

  /** Start a condition on a top-level attribute of the stored document. */
  static where(attribute: string): WaldeStoreConditionBuilder {
    return new WaldeStoreConditionBuilder(attribute);
  }

  /** The sort-key range of exactly one value. */
  static eq(value: string): WaldeStoreSortKeyRange {
    return sortKeyCompare('eq', value);
  }

  /** The sort-key range from `low` to `high`, both included. */
  static between(low: string, high: string): WaldeStoreSortKeyRange {
    return sortKeyBetween(low, high);
  }

  /** The sort-key range of the values starting with `prefix`. */
  static beginsWith(prefix: string): WaldeStoreSortKeyRange {
    return sortKeyBeginsWith(prefix);
  }

  static gt(value: string): WaldeStoreSortKeyRange {
    return sortKeyCompare('gt', value);
  }

  static gte(value: string): WaldeStoreSortKeyRange {
    return sortKeyCompare('gte', value);
  }

  static lt(value: string): WaldeStoreSortKeyRange {
    return sortKeyCompare('lt', value);
  }

  static lte(value: string): WaldeStoreSortKeyRange {
    return sortKeyCompare('lte', value);
  }

  /**
   * Start a permission grant for this store class. Chain `.read()`, `.write()`
   * or both and place the result in a Cloud API handler's `readonly permissions`.
   */
  static grant<TStoreClass extends WaldeStoreClass>(
    this: TStoreClass,
  ): WaldeStoreGrant<TStoreClass, never> {
    return new WaldeStoreGrant<TStoreClass, never>(this, []);
  }

  /**
   * Hold the list of version classes, latest first, for a store's `schema`
   * setting. The type checks the chain at compile time (see
   * `WaldeStoreVersionChain`); the body validates the same rules again for
   * code that bypasses the type check, because the deploy path strips types.
   * The returned list is frozen.
   */
  static versions<T extends readonly WaldeStoreVersionClass[]>(
    ...classes: T & WaldeStoreVersionChain<T>
  ): T {
    assertWaldeStoreVersionChain(classes);
    return Object.freeze([...classes]) as unknown as T;
  }
}
