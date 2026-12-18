import { Future, Result, err, ok } from '@/std';
import { QueryStore } from '@/sdk/domain/interactors/store/query-store';
import { toWaldeError, WaldeValidationError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeStoreSortKeyRange } from '@/sdk/domain/entities/store-condition';
import type { StoreDefinition } from '@/sdk/domain/entities/store-definition';
import type { StorePage, WaldeStoreQueryOperation } from '@/sdk/domain/ports/in/store-operations';
import type { StoreFutureDependencies } from './store-future';

/** The most items one query page holds. */
export const STORE_QUERY_MAX_LIMIT = 1000;

export interface StoreQueryFutureParams {
  definition: StoreDefinition;
  /** The index the query reads, or none for the table. */
  index?: string;
  partitionValue: string;
  range?: WaldeStoreSortKeyRange;
  descending?: boolean;
  limit?: number;
  cursor?: string;
}

/**
 * Terminal future of `store.query(partition)` and
 * `store.index(name).query(partition)`: one page of one partition, in
 * sort-key order (`descending()` reverses it), an object with `items` and
 * `nextCursor`. The chain's `limit` is an integer from 1 to 1,000, and a
 * page also stops at 1 MB. `nextCursor` is the empty string on the last
 * page; a page that ends exactly at `limit` may be followed by an empty
 * one. A table query reads strongly, an index query eventually.
 */
export class StoreQueryFuture<TDocument>
  extends Future<StorePage<TDocument>, StoreQueryFuture<TDocument>>
  implements WaldeStoreQueryOperation<TDocument>
{
  constructor(
    private readonly dependencies: StoreFutureDependencies,
    private readonly params: StoreQueryFutureParams,
  ) {
    super({ parent: undefined as unknown as StoreQueryFuture<TDocument> });
  }

  /** Read only the sort-key values in a range built with `WaldeStore.between`, `beginsWith`, `eq`, `gt`, `gte`, `lt` or `lte`. */
  sortKey(range: WaldeStoreSortKeyRange): StoreQueryFuture<TDocument> {
    if (!(range instanceof WaldeStoreSortKeyRange)) {
      throw new WaldeValidationError(
        `Store "${this.params.definition.name}": .sortKey(...) takes a range built with WaldeStore.between, beginsWith, eq, gt, gte, lt or lte.`,
        { store: this.params.definition.name },
      );
    }
    const sortKey = this.params.index === undefined
      ? this.params.definition.sortKey
      : this.params.definition.indexNamed(this.params.index)?.sortKey ?? null;
    if (sortKey === null) {
      throw new WaldeValidationError(
        `Store "${this.params.definition.name}": ${this.params.index === undefined ? 'the store' : `the index "${this.params.index}"`} has no sort key, so a query cannot read a sort-key range.`,
        { store: this.params.definition.name, index: this.params.index },
      );
    }
    return new StoreQueryFuture<TDocument>(this.dependencies, { ...this.params, range });
  }

  /** Read the partition from the highest sort key down. */
  descending(): StoreQueryFuture<TDocument> {
    return new StoreQueryFuture<TDocument>(this.dependencies, { ...this.params, descending: true });
  }

  /** Hold at most `limit` items in the page: an integer from 1 to 1,000, refused on the spot otherwise. */
  limit(limit: number): StoreQueryFuture<TDocument> {
    if (!Number.isInteger(limit) || limit < 1 || limit > STORE_QUERY_MAX_LIMIT) {
      throw new WaldeValidationError(
        `Store "${this.params.definition.name}" requires the query limit to be an integer from 1 to ${STORE_QUERY_MAX_LIMIT}; received ${JSON.stringify(limit) ?? String(limit)}.`,
        { store: this.params.definition.name, limit },
      );
    }
    return new StoreQueryFuture<TDocument>(this.dependencies, { ...this.params, limit });
  }

  /** Resume the query after the page that returned `cursor`; the empty string starts at the beginning. */
  cursor(cursor: string): StoreQueryFuture<TDocument> {
    return new StoreQueryFuture<TDocument>(this.dependencies, { ...this.params, cursor });
  }

  async resolve(): Promise<Result<StorePage<TDocument>, WaldeError>> {
    try {
      const page = await new QueryStore({
        engineFactory: this.dependencies.engineFactory(),
        grants: this.dependencies.grants,
      }).execute({
        definition: this.params.definition,
        query: {
          index: this.params.index,
          partitionValue: this.params.partitionValue,
          range: this.params.range?.node,
          descending: this.params.descending,
          limit: this.params.limit,
          cursor: this.params.cursor,
        },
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
