import { Result, err, ok } from '@/std';
import { WaldeError, WaldeStoreSchemaError } from '@/sdk/domain/errors';
import type { StoreAttributes, StoreDefinition, StoreKey } from '@/sdk/domain/entities/store-definition';
import type { StorePage } from '@/sdk/domain/ports/in/store-operations';
import type { StoreEngineScan } from '@/sdk/domain/ports/out/store-engine';
import { resolveStoreEngine } from './resolve-store-engine';
import type { StoreOperationDependencies } from './resolve-store-engine';

export type { StorePage };

export interface ScanStoreInput {
  definition: StoreDefinition;
  scan: StoreEngineScan;
}

/**
 * Read one page of a store. Every item of the engine's page is turned into
 * the current document type the way a `get` turns one document, and one
 * item that fails fails the page with its key named. The order of the items
 * is unspecified.
 */
export class ScanStore {
  constructor(private readonly dependencies: StoreOperationDependencies) {}

  async execute(input: ScanStoreInput): Promise<Result<StorePage, WaldeError>> {
    const engine = await resolveStoreEngine(this.dependencies, { definition: input.definition, capability: 'read' });
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }

    const page = await engine.unwrap().scan(input.scan);
    if (page.isErr()) {
      return err(page.unwrapErr());
    }

    const items: unknown[] = [];
    for (const attributes of page.value.items) {
      const key = keyOf(input.definition, attributes);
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

/**
 * The key of one stored item, read from its key attribute for the document's
 * read and for the errors that name it. An item without a string key
 * attribute is a schema error naming what it carries: no engine should ever
 * answer one.
 */
function keyOf(definition: StoreDefinition, attributes: StoreAttributes): Result<StoreKey, WaldeStoreSchemaError> {
  const value = attributes[definition.partitionKey];
  if (typeof value === 'string') {
    return ok({ name: definition.partitionKey, value });
  }
  return err(new WaldeStoreSchemaError(
    `Store "${definition.name}" read an item whose key attribute "${definition.partitionKey}" is not a string: ${JSON.stringify(value) ?? String(value)}.`,
    { store: definition.name, key: value },
  ));
}
