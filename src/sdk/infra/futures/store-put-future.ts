import { Result, err } from '@/std';
import { PutStoreDocument } from '@/sdk/domain/interactors/store/put-store-document';
import { toWaldeError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreDefinition } from '@/sdk/domain/entities/store-definition';
import { Future } from '@/std';
import type { StoreFutureDependencies } from './store-future';

export interface StorePutFutureParams {
  definition: StoreDefinition;
  /** The document as the handler wrote it: a plain object carrying the key attribute. */
  document: unknown;
}

/**
 * Terminal future of `store.put(document)`. The key was validated when the
 * future was created; on resolve the document is prepared for the write and
 * handed to the store's engine, which replaces the document that carries the
 * same key. Resolves to nothing.
 */
export class StorePutFuture extends Future<void, StorePutFuture> {
  constructor(
    private readonly dependencies: StoreFutureDependencies,
    private readonly params: StorePutFutureParams,
  ) {
    super({ parent: undefined as unknown as StorePutFuture });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    try {
      return await new PutStoreDocument({
        engineFactory: this.dependencies.engineFactory(),
        grants: this.dependencies.grants,
      }).execute({ definition: this.params.definition, document: this.params.document });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
