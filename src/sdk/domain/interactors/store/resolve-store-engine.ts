import { Result, err } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { StoreDefinition } from '@/sdk/domain/entities/store-definition';
import type { WaldeStoreCapability } from '@/sdk/domain/entities/store-grant';
import type { IStoreEngine, IStoreEngineFactory } from '@/sdk/domain/ports/out/store-engine';
import { guardStoreAccess } from './guard-store-access';

/**
 * The two dependencies every store operation receives by constructor: the
 * factory that resolves the engine of a store, and the validated grant set
 * of the handler calling `this.cloud()`.
 */
export interface StoreOperationDependencies {
  engineFactory: IStoreEngineFactory;
  grants: WaldeGrantSet;
}

export interface ResolveStoreEngineInput {
  definition: StoreDefinition;
  capability: WaldeStoreCapability;
}

/**
 * The steps the four operations share: run the access guard, then ask the
 * factory for the engine of the definition. A refused operation answers its
 * `WaldeStoreAccessError` before any engine is built; a factory that cannot
 * resolve the engine answers its own error.
 */
export async function resolveStoreEngine(
  dependencies: StoreOperationDependencies,
  input: ResolveStoreEngineInput,
): Promise<Result<IStoreEngine, WaldeError>> {
  const refused = guardStoreAccess({
    definition: input.definition,
    capability: input.capability,
    grants: dependencies.grants,
  });
  if (refused !== null) {
    return err(refused);
  }
  return await dependencies.engineFactory.engineOf(input.definition);
}
