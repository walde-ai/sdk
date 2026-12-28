import { Result, err, none, ok, some } from '@/std';
import type { Option } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreDefinition, StoreKey } from '@/sdk/domain/entities/store-definition';
import { resolveStoreEngine } from './resolve-store-engine';
import type { StoreOperationDependencies } from './resolve-store-engine';

export interface GetStoreDocumentInput {
  definition: StoreDefinition;
  key: StoreKey;
}

/**
 * Read one document by its key, as the last write left it. The stored
 * attributes are turned into the current document type — validated and
 * upgraded through the schema versions when the store declares them — and
 * the operation resolves to an `Option` of it: `none` when the key does not
 * exist.
 */
export class GetStoreDocument {
  constructor(private readonly dependencies: StoreOperationDependencies) {}

  async execute(input: GetStoreDocumentInput): Promise<Result<Option<unknown>, WaldeError>> {
    const engine = await resolveStoreEngine(this.dependencies, { definition: input.definition, capability: 'read' });
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }

    const found = await engine.unwrap().get(input.key);
    if (found.isErr()) {
      return err(found.unwrapErr());
    }
    if (found.value.isNone()) {
      return ok(none());
    }

    const document = input.definition.resolveRead(found.value.value, input.key);
    if (document.isErr()) {
      return err(document.unwrapErr());
    }
    // `Option` holds a non-null value; a schema's output is one, or the read
    // above refused it.
    return ok(some(document.unwrap() as NonNullable<unknown>));
  }
}
