import { Result, err, ok } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreConditionNode } from '@/sdk/domain/entities/store-condition';
import type { StoreDefinition, StoreKey } from '@/sdk/domain/entities/store-definition';
import type { StoreEngineUpdateOutcome } from '@/sdk/domain/ports/out/store-engine';
import { resolveStoreEngine } from './resolve-store-engine';
import type { StoreOperationDependencies } from './resolve-store-engine';

export interface UpdateStoreDocumentInput {
  definition: StoreDefinition;
  key: StoreKey;
  /** The top-level attributes the update sets, as the handler wrote them. */
  set: unknown;
  /** The numbers the update adds, as the handler wrote them. */
  add: unknown;
  /** The condition the stored document must meet, if any. */
  when?: StoreConditionNode;
}

/**
 * Update one document atomically: set attributes and add to numbers under
 * an optional condition, in one engine call. The values are validated by
 * `StoreDefinition.validateUpdate` (on a versioned store, against the
 * current version and with `schemaVersion` stamped). A missing document is
 * created unless the condition requires it to exist. Resolves to `updated`,
 * or to `condition-failed` when the condition did not hold.
 */
export class UpdateStoreDocument {
  constructor(private readonly dependencies: StoreOperationDependencies) {}

  async execute(input: UpdateStoreDocumentInput): Promise<Result<StoreEngineUpdateOutcome, WaldeError>> {
    const engine = await resolveStoreEngine(this.dependencies, { definition: input.definition, capability: 'write' });
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }

    const prepared = input.definition.validateUpdate({ set: input.set, add: input.add });
    if (prepared.isErr()) {
      return err(prepared.unwrapErr());
    }

    const updated = await engine.unwrap().update({
      key: input.key,
      set: prepared.value.set,
      add: prepared.value.add,
      when: input.when,
    });
    if (updated.isErr()) {
      return err(updated.unwrapErr());
    }
    return ok({ outcome: updated.value.outcome });
  }
}
