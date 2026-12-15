import { Result, err, ok } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreDefinition, StoreKey } from '@/sdk/domain/entities/store-definition';
import { resolveStoreEngine } from './resolve-store-engine';
import type { StoreOperationDependencies } from './resolve-store-engine';

export interface DeleteStoreDocumentInput {
  definition: StoreDefinition;
  key: StoreKey;
}

/**
 * Delete the document a key addresses. The operation resolves to nothing
 * and succeeds when the key does not exist.
 */
export class DeleteStoreDocument {
  constructor(private readonly dependencies: StoreOperationDependencies) {}

  async execute(input: DeleteStoreDocumentInput): Promise<Result<void, WaldeError>> {
    const engine = await resolveStoreEngine(this.dependencies, { definition: input.definition, capability: 'write' });
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }

    const deleted = await engine.unwrap().delete(input.key);
    if (deleted.isErr()) {
      return err(deleted.unwrapErr());
    }
    return ok(undefined);
  }
}
