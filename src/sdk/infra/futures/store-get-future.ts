import { Future, Result, Some, err, none, ok } from '@/std';
import type { Option } from '@/std';
import { GetStoreDocument } from '@/sdk/domain/interactors/store/get-store-document';
import { toWaldeError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreDefinition, StoreKey } from '@/sdk/domain/entities/store-definition';
import type { StoreFutureDependencies } from './store-future';

export interface StoreGetFutureParams {
  definition: StoreDefinition;
  key: StoreKey;
}

/**
 * Terminal future of `store.get(key)`, a strongly consistent read. Resolves
 * to an `Option` of the document in the store's current document type —
 * `none` when the key does not exist — or to the error a refused read names.
 */
export class StoreGetFuture<TDocument> extends Future<Option<TDocument>, StoreGetFuture<TDocument>> {
  constructor(
    private readonly dependencies: StoreFutureDependencies,
    private readonly params: StoreGetFutureParams,
  ) {
    super({ parent: undefined as unknown as StoreGetFuture<TDocument> });
  }

  async resolve(): Promise<Result<Option<TDocument>, WaldeError>> {
    try {
      const found = await new GetStoreDocument({
        engineFactory: this.dependencies.engineFactory(),
        grants: this.dependencies.grants,
      }).execute({ definition: this.params.definition, key: this.params.key });
      if (found.isErr()) {
        return err(found.unwrapErr());
      }
      if (found.value.isNone()) {
        return ok(none());
      }
      // `Option` holds a non-null value; a schema's output is one, or the
      // read refused it. The cast carries that past the unresolved generic.
      const document = new Some<TDocument>(found.value.value as NonNullable<TDocument>) as Option<TDocument>;
      return ok(document);
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
