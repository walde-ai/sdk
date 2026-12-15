import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { StoreDefinition } from '@/sdk/domain/entities/store-definition';
import type { WaldeStoreCapability } from '@/sdk/domain/entities/store-grant';
import { WaldeStoreAccessError } from '@/sdk/domain/errors';

export interface GuardStoreAccessInput {
  definition: StoreDefinition;
  capability: WaldeStoreCapability;
  /** The validated grant set of the handler calling `this.cloud()`. */
  grants: WaldeGrantSet;
}

/**
 * The runtime access guard of the store data plane. Every store operation
 * requires a grant on that exact store class covering the operation's
 * capability (`read` for `get`/`scan`, `write` for `put`/`delete`). When the
 * grant set does not cover it, this returns the `WaldeStoreAccessError` the
 * operation resolves to before any engine is built.
 */
export function guardStoreAccess(input: GuardStoreAccessInput): WaldeStoreAccessError | null {
  const { definition, capability, grants } = input;
  if (grants.covers(definition.storeClass, capability)) {
    return null;
  }

  const grantedCapabilities = [...grants.capabilitiesOf(definition.storeClass)];
  return new WaldeStoreAccessError(
    `The Cloud API handler ${grants.handlerName} does not grant ${capability} on the store "${definition.name}". Add ${definition.storeClass.name}.grant().${capability}() to its readonly permissions.`,
    {
      handler: grants.handlerName,
      store: definition.name,
      storeClass: definition.storeClass.name,
      capability,
      grantedCapabilities,
    },
  );
}
