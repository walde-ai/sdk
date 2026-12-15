import { Future, Result, err } from '@/std';
import type { WaldeStoreClass } from '@/sdk/domain/entities/store';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { WaldeValidationError } from '@/sdk/domain/errors';
import type { StoreDefinition } from '@/sdk/domain/entities/store-definition';
import type {
  StoreDocumentOf,
  StoreKeyOf,
  StorePutKeyOf,
  WaldeStoreOperations,
} from '@/sdk/domain/ports/in/store-operations';
import type { IStoreEngine, IStoreEngineFactory } from '@/sdk/domain/ports/out/store-engine';
import { StoreDeleteFuture } from './store-delete-future';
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
 * the store's definition and the handler's grant set. It exposes the four
 * terminal futures — `put`, `get`, `delete` and `scan` — and validates every
 * key eagerly when the terminal future is created.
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
    this.definition.validateKey({ [this.definition.partitionKey]: this.keyAttributeOf(document) });
    return new StorePutFuture(this.dependencies, { definition: this.definition, document });
  }

  /** Read the document a key addresses; resolves to an `Option` of it, `none` when the key does not exist. */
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
      `Store "${this.definition.name}" is reached through one of its operations: call .put(document), .get(key), .delete(key) or .scan() and resolve the future that returns.`,
      { store: this.definition.name },
    ));
  }

  /** The raw key attribute of a `put` document, for the eager key validation; a document that is no object carries none. */
  private keyAttributeOf(document: unknown): unknown {
    if (typeof document !== 'object' || document === null || Array.isArray(document)) {
      return undefined;
    }
    return (document as Record<string, unknown>)[this.definition.partitionKey];
  }
}
