import { Result, err, ok } from '@/std';
import { WaldeError, WaldeValidationError } from '@/sdk/domain/errors';
import type { StoreDefinition, StoreKey } from '@/sdk/domain/entities/store-definition';
import { resolveStoreEngine } from './resolve-store-engine';
import type { StoreOperationDependencies } from './resolve-store-engine';

export interface PutStoreDocumentInput {
  definition: StoreDefinition;
  /** The document as the handler wrote it: a plain object carrying the key attribute. */
  document: unknown;
}

/**
 * Write a document to its store. The document is prepared for the write —
 * validated against the current schema version when the store declares one,
 * and kept within the size limit — its key read from the key attribute, and
 * the attributes handed to the engine, which replaces any document that
 * carries the same key. Resolves to nothing.
 */
export class PutStoreDocument {
  constructor(private readonly dependencies: StoreOperationDependencies) {}

  async execute(input: PutStoreDocumentInput): Promise<Result<void, WaldeError>> {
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
      key = input.definition.validateKey({ [input.definition.partitionKey]: attributes.value[input.definition.partitionKey] });
    } catch (error) {
      if (error instanceof WaldeValidationError) {
        return err(error);
      }
      throw error;
    }

    const written = await engine.unwrap().put(key, attributes.value);
    if (written.isErr()) {
      return err(written.unwrapErr());
    }
    return ok(undefined);
  }
}
