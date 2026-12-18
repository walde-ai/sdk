import { Result, err, ok } from '@/std';
import { WaldeError, WaldeValidationError } from '@/sdk/domain/errors';
import type { StoreDefinition, StoreKey } from '@/sdk/domain/entities/store-definition';
import type { StoreEngineCreateOutcome } from '@/sdk/domain/ports/out/store-engine';
import { resolveStoreEngine } from './resolve-store-engine';
import type { StoreOperationDependencies } from './resolve-store-engine';

export interface CreateStoreDocumentInput {
  definition: StoreDefinition;
  /** The document as the handler wrote it: a plain object carrying the key attributes. */
  document: unknown;
}

/**
 * Write a document only when no document carries its key. The document is
 * prepared as `put` prepares it, and the engine writes it under a condition
 * that the key does not exist. Resolves to `created`, or to `exists` with
 * the stored document left as it was: a retried `create` that already
 * succeeded answers `exists`, which callers that need idempotency read as
 * "already done".
 */
export class CreateStoreDocument {
  constructor(private readonly dependencies: StoreOperationDependencies) {}

  async execute(input: CreateStoreDocumentInput): Promise<Result<StoreEngineCreateOutcome, WaldeError>> {
    const engine = await resolveStoreEngine(this.dependencies, { definition: input.definition, capability: 'write' });
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }

    const attributes = input.definition.validateWrite(input.document);
    if (attributes.isErr()) {
      return err(attributes.unwrapErr());
    }

    let key: StoreKey;
    try {
      key = input.definition.keyOfDocument(attributes.value);
    } catch (error) {
      if (error instanceof WaldeValidationError) {
        return err(error);
      }
      throw error;
    }

    const created = await engine.unwrap().create(key, attributes.value);
    if (created.isErr()) {
      return err(created.unwrapErr());
    }
    return ok({ outcome: created.value.outcome });
  }
}
