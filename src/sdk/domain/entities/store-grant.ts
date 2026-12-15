import { WaldeGrant } from './grant/walde-grant';
import type { WaldeGrantKind } from './grant/grant-kinds';
import type { WaldeStoreClass } from './store';
import { StoreDefinitionReader, isWaldeStoreClass } from './store-definition-reader';

/**
 * The grant kind string for Walde stores.
 */
export const STORE_GRANT_KIND_NAME = 'store' as const;

/**
 * The capabilities a store grant offers: `read` (covers `get` and `scan`) and
 * `write` (covers `put` and `delete`).
 */
export type WaldeStoreCapability = 'read' | 'write';

/**
 * The canonical order of store capabilities: `read`, then `write`.
 */
export const STORE_CAPABILITIES: readonly WaldeStoreCapability[] = Object.freeze(['read', 'write']);

function canonicalStoreCapabilities<TCapability extends WaldeStoreCapability>(
  capabilities: readonly TCapability[],
): TCapability[] {
  return STORE_CAPABILITIES.filter((capability): capability is TCapability =>
    capabilities.includes(capability as TCapability),
  );
}

/**
 * A frozen grant over a `WaldeStore` subclass, built through
 * `<StoreClass>.grant()` and extended with `.read()` and `.write()`.
 */
export class WaldeStoreGrant<
  TStoreClass extends WaldeStoreClass,
  TCapability extends WaldeStoreCapability,
> extends WaldeGrant<typeof STORE_GRANT_KIND_NAME, TStoreClass, TCapability> {
  constructor(resource: TStoreClass, capabilities: readonly TCapability[]) {
    super(STORE_GRANT_KIND_NAME, resource, canonicalStoreCapabilities(capabilities));
    Object.freeze(this);
  }

  read(): WaldeStoreGrant<TStoreClass, TCapability | 'read'> {
    return new WaldeStoreGrant<TStoreClass, TCapability | 'read'>(
      this.resource,
      [...this.capabilities, 'read'],
    );
  }

  write(): WaldeStoreGrant<TStoreClass, TCapability | 'write'> {
    return new WaldeStoreGrant<TStoreClass, TCapability | 'write'>(
      this.resource,
      [...this.capabilities, 'write'],
    );
  }
}

/**
 * Registry entry for the `store` grant kind.
 */
export const STORE_GRANT_KIND: WaldeGrantKind = Object.freeze({
  kind: STORE_GRANT_KIND_NAME,
  capabilities: STORE_CAPABILITIES,
  isResource: (value: unknown): boolean => isWaldeStoreClass(value),
  resourceName: (resource: unknown): string => new StoreDefinitionReader().fromClass(resource).name,
  noun: 'store',
});
