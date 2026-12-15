import { Future, Result, err } from '@/std';
import { DeleteStoreDocument } from '@/sdk/domain/interactors/store/delete-store-document';
import { toWaldeError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreDefinition, StoreKey } from '@/sdk/domain/entities/store-definition';
import type { StoreFutureDependencies } from './store-future';

export interface StoreDeleteFutureParams {
  definition: StoreDefinition;
  key: StoreKey;
}

/**
 * Terminal future of `store.delete(key)`. Resolves to nothing, and
 * succeeds when the key does not exist.
 */
export class StoreDeleteFuture extends Future<void, StoreDeleteFuture> {
  constructor(
    private readonly dependencies: StoreFutureDependencies,
    private readonly params: StoreDeleteFutureParams,
  ) {
    super({ parent: undefined as unknown as StoreDeleteFuture });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    try {
      return await new DeleteStoreDocument({
        engineFactory: this.dependencies.engineFactory(),
        grants: this.dependencies.grants,
      }).execute({ definition: this.params.definition, key: this.params.key });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
