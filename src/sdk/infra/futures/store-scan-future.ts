import { Future, Result, err, ok } from '@/std';
import { ScanStore } from '@/sdk/domain/interactors/store/scan-store';
import type { StorePage, WaldeStoreScanOperation } from '@/sdk/domain/ports/in/store-operations';
import { toWaldeError, WaldeValidationError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreDefinition } from '@/sdk/domain/entities/store-definition';
import type { StoreFutureDependencies } from './store-future';

export interface StoreScanFutureParams {
  definition: StoreDefinition;
  limit?: number;
  cursor?: string;
}

/**
 * Terminal future of `store.scan()`: one page of the store, an object with
 * `items` and `nextCursor`. The chain's `limit` — an integer of at least
 * one, checked when it is given — bounds the page, which also stops when its
 * items reach 1 MB; the chain's `cursor`, returned by a previous page,
 * resumes after it. `nextCursor` is the empty string on the last page. The
 * order of the items is unspecified and differs between the Lambda and
 * `walde dev`.
 */
export class StoreScanFuture<TDocument>
  extends Future<StorePage<TDocument>, StoreScanFuture<TDocument>>
  implements WaldeStoreScanOperation<TDocument>
{
  constructor(
    private readonly dependencies: StoreFutureDependencies,
    private readonly params: StoreScanFutureParams,
  ) {
    super({ parent: undefined as unknown as StoreScanFuture<TDocument> });
  }

  /** Hold at most `limit` items in the page. Refused on the spot when it is not an integer of at least one. */
  limit(limit: number): StoreScanFuture<TDocument> {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new WaldeValidationError(
        `Store "${this.params.definition.name}" requires the scan limit to be an integer of at least one; received ${JSON.stringify(limit) ?? String(limit)}.`,
        { store: this.params.definition.name, limit },
      );
    }
    return new StoreScanFuture<TDocument>(this.dependencies, { ...this.params, limit });
  }

  /** Resume the scan after the page that returned `cursor`. */
  cursor(cursor: string): StoreScanFuture<TDocument> {
    return new StoreScanFuture<TDocument>(this.dependencies, { ...this.params, cursor });
  }

  async resolve(): Promise<Result<StorePage<TDocument>, WaldeError>> {
    try {
      const page = await new ScanStore({
        engineFactory: this.dependencies.engineFactory(),
        grants: this.dependencies.grants,
      }).execute({
        definition: this.params.definition,
        scan: { limit: this.params.limit, cursor: this.params.cursor },
      });
      if (page.isErr()) {
        return err(page.unwrapErr());
      }
      return ok({ items: page.value.items as TDocument[], nextCursor: page.value.nextCursor });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
