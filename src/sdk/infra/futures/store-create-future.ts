import { Future, Result, err } from '@/std';
import { CreateStoreDocument } from '@/sdk/domain/interactors/store/create-store-document';
import { toWaldeError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreDefinition } from '@/sdk/domain/entities/store-definition';
import type { StoreCreateOutcome } from '@/sdk/domain/ports/in/store-operations';
import type { StoreFutureDependencies } from './store-future';

export interface StoreCreateFutureParams {
  definition: StoreDefinition;
  /** The document as the handler wrote it: a plain object carrying the key attributes. */
  document: unknown;
}

/**
 * Terminal future of `store.create(document)`. The key was validated when
 * the future was created; on resolve the document is prepared as for a
 * `put` and written only when no document carries its key. Resolves to
 * `{ outcome: 'created' }` or `{ outcome: 'exists' }`.
 */
export class StoreCreateFuture extends Future<StoreCreateOutcome, StoreCreateFuture> {
  constructor(
    private readonly dependencies: StoreFutureDependencies,
    private readonly params: StoreCreateFutureParams,
  ) {
    super({ parent: undefined as unknown as StoreCreateFuture });
  }

  async resolve(): Promise<Result<StoreCreateOutcome, WaldeError>> {
    try {
      return await new CreateStoreDocument({
        engineFactory: this.dependencies.engineFactory(),
        grants: this.dependencies.grants,
      }).execute({ definition: this.params.definition, document: this.params.document });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
