import { Result, err, ok } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreDefinition } from '@/sdk/domain/entities/store-definition';
import type { StorePage } from '@/sdk/domain/ports/in/store-operations';
import type { StoreEngineQuery } from '@/sdk/domain/ports/out/store-engine';
import { resolveStoreEngine } from './resolve-store-engine';
import type { StoreOperationDependencies } from './resolve-store-engine';
import { keyOfStoredItem } from './scan-store';

export interface QueryStoreInput {
  definition: StoreDefinition;
  query: StoreEngineQuery;
}

/**
 * Read one page of one partition of a store's table or of one of its
 * indexes, in sort-key order. Every item is turned into the current
 * document type the way a `get` turns one document, and one item that fails
 * fails the page with its key named.
 */
export class QueryStore {
  constructor(private readonly dependencies: StoreOperationDependencies) {}

  async execute(input: QueryStoreInput): Promise<Result<StorePage, WaldeError>> {
    const engine = await resolveStoreEngine(this.dependencies, { definition: input.definition, capability: 'read' });
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }

    const page = await engine.unwrap().query(input.query);
    if (page.isErr()) {
      return err(page.unwrapErr());
    }

    const items: unknown[] = [];
    for (const attributes of page.value.items) {
      const key = keyOfStoredItem(input.definition, attributes);
      if (key.isErr()) {
        return err(key.unwrapErr());
      }
      const document = input.definition.resolveRead(attributes, key.unwrap());
      if (document.isErr()) {
        return err(document.unwrapErr());
      }
      items.push(document.unwrap());
    }

    return ok({ items, nextCursor: page.value.nextCursor });
  }
}
