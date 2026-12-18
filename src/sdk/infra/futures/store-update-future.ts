import { Future, Result, err } from '@/std';
import { UpdateStoreDocument } from '@/sdk/domain/interactors/store/update-store-document';
import { toWaldeError, WaldeValidationError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeStoreCondition } from '@/sdk/domain/entities/store-condition';
import type { StoreDefinition, StoreKey } from '@/sdk/domain/entities/store-definition';
import type {
  StoreUpdateAddOf,
  StoreUpdateOutcome,
  StoreUpdateSetOf,
  WaldeStoreUpdateOperation,
} from '@/sdk/domain/ports/in/store-operations';
import type { StoreFutureDependencies } from './store-future';

/** The parts of an update chain: what it sets, adds and requires. */
export interface StoreUpdateChain {
  readonly set: Readonly<Record<string, unknown>>;
  readonly add: Readonly<Record<string, unknown>>;
  readonly when?: WaldeStoreCondition;
}

export const EMPTY_STORE_UPDATE_CHAIN: StoreUpdateChain = Object.freeze({ set: Object.freeze({}), add: Object.freeze({}) });

/**
 * Extend an update chain. Each call of `set` or `add` merges its attributes
 * into the chain's, and each `when` combines with the earlier one through
 * `and`. The arguments are checked on the spot: plain objects, and a
 * condition built from `WaldeStore.where`.
 */
export function extendStoreUpdateChain(
  storeName: string,
  chain: StoreUpdateChain,
  change: { set?: unknown; add?: unknown; when?: unknown },
): StoreUpdateChain {
  for (const [method, value] of [['set', change.set], ['add', change.add]] as const) {
    if (value !== undefined && (typeof value !== 'object' || value === null || Array.isArray(value))) {
      throw new WaldeValidationError(`Store "${storeName}": .${method}(...) takes a plain object of top-level attributes.`, { store: storeName });
    }
  }
  if (change.when !== undefined && !(change.when instanceof WaldeStoreCondition)) {
    throw new WaldeValidationError(`Store "${storeName}": .when(...) takes a condition built from WaldeStore.where(attribute).`, { store: storeName });
  }
  return Object.freeze({
    set: Object.freeze({ ...chain.set, ...(change.set as Record<string, unknown> | undefined) }),
    add: Object.freeze({ ...chain.add, ...(change.add as Record<string, unknown> | undefined) }),
    when: change.when === undefined
      ? chain.when
      : chain.when === undefined ? change.when as WaldeStoreCondition : chain.when.and(change.when as WaldeStoreCondition),
  });
}

export interface StoreUpdateFutureParams {
  definition: StoreDefinition;
  key: StoreKey;
  chain: StoreUpdateChain;
}

/**
 * Terminal future of `store.update(key)`: `add`, `set` and `when` each
 * return a new future, and `resolve` runs one atomic update. Resolves to
 * `{ outcome: 'updated' }` or, when the `when` condition fails,
 * `{ outcome: 'condition-failed' }`.
 */
export class StoreUpdateFuture<TDocument>
  extends Future<StoreUpdateOutcome, StoreUpdateFuture<TDocument>>
  implements WaldeStoreUpdateOperation<TDocument>
{
  constructor(
    private readonly dependencies: StoreFutureDependencies,
    private readonly params: StoreUpdateFutureParams,
  ) {
    super({ parent: undefined as unknown as StoreUpdateFuture<TDocument> });
  }

  /** Add numbers to attributes; a missing attribute starts at zero. */
  add(values: StoreUpdateAddOf<TDocument>): StoreUpdateFuture<TDocument> {
    return this.with({ add: values });
  }

  /** Replace top-level attributes; a key attribute cannot be set. */
  set(values: StoreUpdateSetOf<TDocument>): StoreUpdateFuture<TDocument> {
    return this.with({ set: values });
  }

  /** Require a condition of the stored document; a failed one resolves to `condition-failed`. */
  when(condition: WaldeStoreCondition): StoreUpdateFuture<TDocument> {
    return this.with({ when: condition });
  }

  async resolve(): Promise<Result<StoreUpdateOutcome, WaldeError>> {
    try {
      return await new UpdateStoreDocument({
        engineFactory: this.dependencies.engineFactory(),
        grants: this.dependencies.grants,
      }).execute({
        definition: this.params.definition,
        key: this.params.key,
        set: this.params.chain.set,
        add: this.params.chain.add,
        when: this.params.chain.when?.node,
      });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }

  private with(change: { set?: unknown; add?: unknown; when?: unknown }): StoreUpdateFuture<TDocument> {
    return new StoreUpdateFuture<TDocument>(this.dependencies, {
      ...this.params,
      chain: extendStoreUpdateChain(this.params.definition.name, this.params.chain, change),
    });
  }
}
