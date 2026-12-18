import { Future, Result, err } from '@/std';
import { RunStoreTransaction } from '@/sdk/domain/interactors/store/run-store-transaction';
import type { StoreTransactionRequest } from '@/sdk/domain/interactors/store/run-store-transaction';
import { toWaldeError, WaldeValidationError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { WaldeStoreClass } from '@/sdk/domain/entities/store';
import { WaldeStoreCondition } from '@/sdk/domain/entities/store-condition';
import type { StoreDefinition, StoreKey } from '@/sdk/domain/entities/store-definition';
import { StoreDefinitionReader } from '@/sdk/domain/entities/store-definition-reader';
import type {
  StoreTransactionOutcome,
  WaldeStoreTransactionCheck,
  WaldeStoreTransactionFuture,
} from '@/sdk/domain/ports/in/store-operations';
import type { IStoreEngineFactory } from '@/sdk/domain/ports/out/store-engine';
import { EMPTY_STORE_UPDATE_CHAIN, extendStoreUpdateChain } from './store-update-future';
import type { StoreUpdateChain } from './store-update-future';

/**
 * One operation a transaction callback built: an immutable holder of the
 * request the data plane runs. The update form chains `add`, `set` and
 * `when`, each answering a new operation.
 */
export class StoreTransactionOperationBuilder {
  constructor(
    private readonly built: { definition: StoreDefinition; kind: StoreTransactionRequest['kind']; document?: unknown; key?: StoreKey; chain?: StoreUpdateChain },
  ) {
    Object.freeze(this);
  }

  /** The request this operation stands for. */
  get request(): StoreTransactionRequest {
    const { definition, kind, document, key, chain } = this.built;
    switch (kind) {
      case 'create':
      case 'put':
        return { kind, definition, document };
      case 'update':
        return { kind, definition, key: key!, set: chain!.set, add: chain!.add, when: chain!.when?.node };
      case 'delete':
        return { kind, definition, key: key! };
      case 'check':
        return { kind, definition, key: key!, when: chain!.when!.node };
    }
  }

  add(values: unknown): StoreTransactionOperationBuilder {
    return this.extend({ add: values });
  }

  set(values: unknown): StoreTransactionOperationBuilder {
    return this.extend({ set: values });
  }

  when(condition: unknown): StoreTransactionOperationBuilder {
    return this.extend({ when: condition });
  }

  private extend(change: { set?: unknown; add?: unknown; when?: unknown }): StoreTransactionOperationBuilder {
    if (this.built.kind !== 'update') {
      throw new WaldeValidationError(
        `Store "${this.built.definition.name}": only an update operation of a transaction chains .add, .set and .when.`,
        { store: this.built.definition.name, operation: this.built.kind },
      );
    }
    return new StoreTransactionOperationBuilder({
      ...this.built,
      chain: extendStoreUpdateChain(this.built.definition.name, this.built.chain ?? EMPTY_STORE_UPDATE_CHAIN, change),
    });
  }
}

/**
 * The operations one store offers inside a transaction callback, built by
 * `tx.store(Store)`. Keys are validated on the spot, as on the store's own
 * futures; nothing is read or written until the transaction resolves.
 */
export class StoreTransactionStore<TStoreClass extends WaldeStoreClass> {
  constructor(private readonly definition: StoreDefinition) {}

  create(document: unknown): StoreTransactionOperationBuilder {
    this.definition.keyOfDocument(document);
    return new StoreTransactionOperationBuilder({ definition: this.definition, kind: 'create', document });
  }

  put(document: unknown): StoreTransactionOperationBuilder {
    this.definition.keyOfDocument(document);
    return new StoreTransactionOperationBuilder({ definition: this.definition, kind: 'put', document });
  }

  update(key: unknown): StoreTransactionOperationBuilder {
    return new StoreTransactionOperationBuilder({ definition: this.definition, kind: 'update', key: this.definition.validateKey(key), chain: EMPTY_STORE_UPDATE_CHAIN });
  }

  delete(key: unknown): StoreTransactionOperationBuilder {
    return new StoreTransactionOperationBuilder({ definition: this.definition, kind: 'delete', key: this.definition.validateKey(key) });
  }

  check(key: unknown): WaldeStoreTransactionCheck {
    const validated = this.definition.validateKey(key);
    const definition = this.definition;
    return Object.freeze({
      when(condition: unknown): StoreTransactionOperationBuilder {
        if (!(condition instanceof WaldeStoreCondition)) {
          throw new WaldeValidationError(
            `Store "${definition.name}": .check(key).when(...) takes a condition built from WaldeStore.where(attribute).`,
            { store: definition.name },
          );
        }
        return new StoreTransactionOperationBuilder({ definition, kind: 'check', key: validated, chain: { ...EMPTY_STORE_UPDATE_CHAIN, when: condition } });
      },
    }) as unknown as WaldeStoreTransactionCheck;
  }
}

/** The `tx` a transaction callback receives: `tx.store(Store)` reaches a store's transaction operations. */
export class StoreTransactionBuilder {
  store<TStoreClass extends WaldeStoreClass>(storeClass: TStoreClass): StoreTransactionStore<TStoreClass> {
    return new StoreTransactionStore<TStoreClass>(new StoreDefinitionReader().fromClass(storeClass));
  }
}

export interface StoreTransactionFutureParams {
  grants: WaldeGrantSet;
  engineFactory: () => IStoreEngineFactory;
  /** The handler's callback: builds the operations, performs no reads. */
  build: (tx: StoreTransactionBuilder) => unknown;
}

/**
 * Terminal future of `this.cloud().transaction(tx => [...])`. On resolve
 * the callback builds the operations, each is guarded and validated, and
 * the transaction commits every operation or none, retried on conflicts.
 * Resolves to `{ outcome: 'committed' }` or `{ outcome: 'cancelled',
 * reasons }`, the reasons aligned with the operations.
 */
export class StoreTransactionFuture extends Future<StoreTransactionOutcome, StoreTransactionFuture> implements WaldeStoreTransactionFuture {
  constructor(private readonly params: StoreTransactionFutureParams) {
    super({ parent: undefined as unknown as StoreTransactionFuture });
  }

  async resolve(): Promise<Result<StoreTransactionOutcome, WaldeError>> {
    try {
      const built = this.params.build(new StoreTransactionBuilder());
      if (!Array.isArray(built) || built.some((operation) => !(operation instanceof StoreTransactionOperationBuilder))) {
        return err(new WaldeValidationError(
          'this.cloud().transaction(tx => [...]) requires the callback to return an array of operations built with tx.store(Store).',
        ));
      }
      return await new RunStoreTransaction({
        engineFactory: this.params.engineFactory(),
        grants: this.params.grants,
      }).execute((built as StoreTransactionOperationBuilder[]).map((operation) => operation.request));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
