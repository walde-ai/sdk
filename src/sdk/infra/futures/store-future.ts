import { Future, Result, err } from '@/std';
import type { WaldeStoreClass } from '@/sdk/domain/entities/store';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { WaldeValidationError } from '@/sdk/domain/errors';
import type { StoreDefinition } from '@/sdk/domain/entities/store-definition';
import type {
  StoreDocumentOf,
  StoreIndexNameOf,
  StoreKeyOf,
  StorePartitionOf,
  StorePutKeyOf,
  WaldeStoreIndexOperations,
  WaldeStoreOperations,
} from '@/sdk/domain/ports/in/store-operations';
import type { IStoreEngine, IStoreEngineFactory } from '@/sdk/domain/ports/out/store-engine';
import { StoreCreateFuture } from './store-create-future';
import { StoreDeleteFuture } from './store-delete-future';
import { StoreIndexFuture, readPartitionValue } from './store-index-future';
import { StoreQueryFuture } from './store-query-future';
import { EMPTY_STORE_UPDATE_CHAIN, StoreUpdateFuture } from './store-update-future';
import { StoreGetFuture } from './store-get-future';
import { StorePutFuture } from './store-put-future';
import { StoreScanFuture } from './store-scan-future';

export type { StoreKeyOf, StorePutKeyOf, StoreDocumentOf };

/**
 * What every terminal store future needs: the engine factory, read when the
 * future resolves so a factory installed later is honoured, and the validated
 * grant set of the handler calling `this.cloud()`.
 */
export interface StoreFutureDependencies {
  engineFactory: () => IStoreEngineFactory;
  grants: WaldeGrantSet;
}

export interface StoreFutureParams<TStoreClass extends WaldeStoreClass> extends StoreFutureDependencies {
  definition: StoreDefinition;
}

/**
 * Navigation future returned by `this.cloud().store(StoreClass)`, bound to
 * the store's definition and the handler's grant set. It exposes the
 * terminal futures — `put`, `create`, `get`, `delete`, `update`, `scan` and
 * `query` — and the `index(name)` navigation, and validates every key
 * eagerly when the terminal future is created.
 */
export class StoreFuture<TStoreClass extends WaldeStoreClass>
  extends Future<StoreFuture<TStoreClass>, IStoreEngine>
  implements WaldeStoreOperations<TStoreClass>
{
  private readonly dependencies: StoreFutureDependencies;
  private readonly definition: StoreDefinition;

  constructor(params: StoreFutureParams<TStoreClass>) {
    super({ parent: undefined as unknown as IStoreEngine });
    this.dependencies = { engineFactory: params.engineFactory, grants: params.grants };
    this.definition = params.definition;
  }

  /** The store's definition, as its class declares it. */
  get storeDefinition(): StoreDefinition {
    return this.definition;
  }

  /**
   * Write a document. The document carries the key attribute — the SDK
   * generates no key — and replaces the document that has the same key.
   * Resolves to nothing.
   */
  put(document: StoreDocumentOf<TStoreClass> & StorePutKeyOf<TStoreClass>): StorePutFuture {
    this.definition.keyOfDocument(document);
    return new StorePutFuture(this.dependencies, { definition: this.definition, document });
  }

  /**
   * Write a document only when no document carries its key. Resolves to
   * `{ outcome: 'created' }`, or `{ outcome: 'exists' }` with the stored
   * document unchanged.
   */
  create(document: StoreDocumentOf<TStoreClass> & StorePutKeyOf<TStoreClass>): StoreCreateFuture {
    this.definition.keyOfDocument(document);
    return new StoreCreateFuture(this.dependencies, { definition: this.definition, document });
  }

  /**
   * Update the document a key addresses atomically: chain `.add(...)`,
   * `.set(...)` and `.when(...)`, then resolve. A missing document is
   * created unless the condition requires it to exist.
   */
  update(key: StoreKeyOf<TStoreClass>): StoreUpdateFuture<StoreDocumentOf<TStoreClass>> {
    return new StoreUpdateFuture<StoreDocumentOf<TStoreClass>>(this.dependencies, {
      definition: this.definition,
      key: this.definition.validateKey(key),
      chain: EMPTY_STORE_UPDATE_CHAIN,
    });
  }

  /** Read one page of one partition of the table, in sort-key order, strongly consistent. */
  query(partition: StorePartitionOf<TStoreClass>): StoreQueryFuture<StoreDocumentOf<TStoreClass>> {
    return new StoreQueryFuture<StoreDocumentOf<TStoreClass>>(this.dependencies, {
      definition: this.definition,
      partitionValue: readPartitionValue(this.definition, this.definition.partitionKey, partition, 'the store'),
    });
  }

  /** Reach one of the store's indexes, refused on the spot when the store declares no index of that name. */
  index<TIndex extends StoreIndexNameOf<TStoreClass>>(name: TIndex): WaldeStoreIndexOperations<TStoreClass, TIndex> {
    return new StoreIndexFuture<StoreDocumentOf<TStoreClass>>(this.dependencies, { definition: this.definition, index: name }) as unknown as WaldeStoreIndexOperations<TStoreClass, TIndex>;
  }

  /** Read the document a key addresses, strongly consistent; resolves to an `Option` of it, `none` when the key does not exist. */
  get(key: StoreKeyOf<TStoreClass>): StoreGetFuture<StoreDocumentOf<TStoreClass>> {
    return new StoreGetFuture<StoreDocumentOf<TStoreClass>>(this.dependencies, { definition: this.definition, key: this.definition.validateKey(key) });
  }

  /** Delete the document a key addresses; resolves to nothing and succeeds when the key does not exist. */
  delete(key: StoreKeyOf<TStoreClass>): StoreDeleteFuture {
    return new StoreDeleteFuture(this.dependencies, { definition: this.definition, key: this.definition.validateKey(key) });
  }

  /** Read one page of the store; the chain's `limit` and `cursor` bound and resume the page. */
  scan(): StoreScanFuture<StoreDocumentOf<TStoreClass>> {
    return new StoreScanFuture<StoreDocumentOf<TStoreClass>>(this.dependencies, { definition: this.definition });
  }

  async resolve(): Promise<Result<never, WaldeValidationError>> {
    return err(new WaldeValidationError(
      `Store "${this.definition.name}" is reached through one of its operations: call .put(document), .create(document), .get(key), .delete(key), .update(key), .scan(), .query(partition) or .index(name).query(partition) and resolve the future that returns.`,
      { store: this.definition.name },
    ));
  }
}
