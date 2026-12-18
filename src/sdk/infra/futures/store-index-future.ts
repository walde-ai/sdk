import { Future, Result, err } from '@/std';
import { WaldeValidationError } from '@/sdk/domain/errors';
import type { StoreDefinition } from '@/sdk/domain/entities/store-definition';
import type { StoreFutureDependencies } from './store-future';
import { StoreQueryFuture } from './store-query-future';

export interface StoreIndexFutureParams {
  definition: StoreDefinition;
  index: string;
}

/**
 * Navigation future of `store.index(name)`, bound to one index the store
 * declares (checked when it is created). Its one operation is `query`,
 * eventually consistent: an index lags the table by up to seconds, and an
 * index still being built resolves to `WaldeStoreIndexNotReadyError`.
 */
export class StoreIndexFuture<TDocument> extends Future<never, StoreIndexFuture<TDocument>> {
  constructor(
    private readonly dependencies: StoreFutureDependencies,
    private readonly params: StoreIndexFutureParams,
  ) {
    super({ parent: undefined as unknown as StoreIndexFuture<TDocument> });
    if (params.definition.indexNamed(params.index) === undefined) {
      const declared = params.definition.indexes.map((index) => `"${index.name}"`).join(', ');
      throw new WaldeValidationError(
        `Store "${params.definition.name}" declares no index "${params.index}"; ${declared === '' ? 'it declares no index' : `its indexes are ${declared}`}.`,
        { store: params.definition.name, index: params.index },
      );
    }
  }

  /** Read one page of one partition of the index: the partition is the index's partition key attribute and value. */
  query(partition: Record<string, string>): StoreQueryFuture<TDocument> {
    const index = this.params.definition.indexNamed(this.params.index)!;
    return new StoreQueryFuture<TDocument>(this.dependencies, {
      definition: this.params.definition,
      index: index.name,
      partitionValue: readPartitionValue(this.params.definition, index.partitionKey, partition, `the index "${index.name}"`),
    });
  }

  async resolve(): Promise<Result<never, WaldeValidationError>> {
    return err(new WaldeValidationError(
      `The index "${this.params.index}" of the store "${this.params.definition.name}" is read through .query(partition); resolve the future that returns.`,
      { store: this.params.definition.name, index: this.params.index },
    ));
  }
}

/**
 * The partition value of a query: the object must hold exactly the one
 * partition key attribute, as a non-empty string of at most 1,024 UTF-8
 * bytes. Throws `WaldeValidationError` otherwise.
 */
export function readPartitionValue(definition: StoreDefinition, partitionKey: string, partition: unknown, subject: string): string {
  const properties = typeof partition === 'object' && partition !== null && !Array.isArray(partition) ? Object.keys(partition) : null;
  const value = properties === null ? undefined : (partition as Record<string, unknown>)[partitionKey];
  if (properties === null || properties.length !== 1 || properties[0] !== partitionKey
    || typeof value !== 'string' || value.length === 0 || new TextEncoder().encode(value).length > 1024) {
    throw new WaldeValidationError(
      `Store "${definition.name}": a query of ${subject} takes a partition object with exactly one property named "${partitionKey}", a non-empty string of at most 1,024 UTF-8 bytes.`,
      { store: definition.name, partitionKey, received: properties },
    );
  }
  return value;
}
