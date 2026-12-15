import type { WaldeStoreClass } from '@/sdk/domain/entities/store';
import type { WaldeStoreCapability } from '@/sdk/domain/entities/store-grant';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { UserPoolCapability } from '@/sdk/domain/entities/user-pool-grant';
import type { WaldeStoreOperations } from '@/sdk/domain/ports/in/store-operations';
import type {
  BuildUserPoolVerbBundle,
  WaldeGrantedUserPoolFromBundle,
} from '@/sdk/domain/ports/in/user-pool-operations';
import type { WaldeAnyGrant, WaldeGrant } from './walde-grant';

declare const WALDE_CLOUD_GRANTS: unique symbol;

/**
 * The signature of an operation no grant covers. Its `this` parameter is a
 * string literal type naming the missing capability so the compiler prints
 * error TS2684 with the exact refusal text regardless of arguments. The
 * `never` rest parameter and `unknown` return type allow a client with more
 * capabilities to remain assignable to a narrower helper client type.
 */
export type WaldeMissingPermission<
  TCapability extends string,
  TKind extends string,
> = (
  this: `missing permission: add .grant().${TCapability}() for this ${TKind} to readonly permissions`,
  ...args: never[]
) => unknown;

/**
 * Distributive conditional type that merges every grant in `TGrant` matching
 * `TKind` and the exact `TResource` (checked through the invariant function
 * form) into the union of their capabilities.
 */
export type WaldeGrantCapabilities<
  TGrant extends WaldeAnyGrant,
  TKind extends string,
  TResource,
> = TGrant extends WaldeGrant<TKind, infer R, infer C>
  ? ((resource: R) => R) extends ((resource: TResource) => TResource)
    ? ((resource: TResource) => TResource) extends ((resource: R) => R)
      ? C
      : never
    : never
  : never;

type WaldeMatchingGrant<
  TGrant extends WaldeAnyGrant,
  TKind extends string,
  TResource,
> = TGrant extends WaldeGrant<TKind, infer R, infer _C>
  ? ((resource: R) => R) extends ((resource: TResource) => TResource)
    ? ((resource: TResource) => TResource) extends ((resource: R) => R)
      ? true
      : never
    : never
  : never;

type WaldeGrantTripleForCapability<
  TKind extends string,
  TResource,
  TCapability extends string,
> = TCapability extends string
  ? {
      readonly kind: (kind: TKind) => TKind;
      readonly resource: (resource: TResource) => TResource;
      readonly capability: (capability: TCapability) => TCapability;
    }
  : never;

/**
 * Maps a grant union to one invariant object triple per granted
 * `(kind, resource, capability)`. Placed in a contravariant function
 * parameter position on `WaldeGrantedCloud` so one client is assignable to
 * another iff every triple required by the target is present in the source.
 */
export type WaldeGrantTriples<TGrant extends WaldeAnyGrant> =
  TGrant extends WaldeGrant<infer TKind, infer TResource, infer TCapability>
    ? WaldeGrantTripleForCapability<TKind, TResource, TCapability>
    : never;

type WaldeStoreOperationCapability = {
  readonly get: 'read';
  readonly scan: 'read';
  readonly put: 'write';
  readonly delete: 'write';
};

/**
 * The store operation surface returned by `this.cloud().store(StoreClass)`:
 * each operation whose required capability is in `TCapabilities` carries its
 * full signature from `WaldeStoreOperations`; every other operation resolves
 * to `WaldeMissingPermission`.
 */
export type WaldeGrantedStore<
  TStoreClass extends WaldeStoreClass,
  TCapabilities extends WaldeStoreCapability,
> = {
  [K in keyof WaldeStoreOperationCapability]: WaldeStoreOperationCapability[K] extends TCapabilities
    ? WaldeStoreOperations<TStoreClass>[K]
    : WaldeMissingPermission<WaldeStoreOperationCapability[K], 'store'>;
};

/**
 * The handler client type returned by `this.cloud()`.
 */
export type WaldeGrantedCloud<TGrant extends WaldeAnyGrant> = {
  readonly [WALDE_CLOUD_GRANTS]: (triple: WaldeGrantTriples<TGrant>) => void;
  store<TStoreClass extends WaldeStoreClass>(
    this: [WaldeMatchingGrant<TGrant, 'store', TStoreClass>] extends [never]
      ? 'missing permission: add a grant of this store to readonly permissions'
      : unknown,
    storeClass: TStoreClass,
  ): WaldeGrantedStore<TStoreClass, WaldeGrantCapabilities<TGrant, 'store', TStoreClass>>;
  userPool<TPoolClass extends WaldeUserPoolClass>(
    this: [WaldeMatchingGrant<TGrant, 'user-pool', TPoolClass>] extends [never]
      ? 'missing permission: add a grant of this user pool to readonly permissions'
      : unknown,
    poolClass: TPoolClass,
  ): WaldeGrantedUserPoolFromBundle<
    TPoolClass,
    BuildUserPoolVerbBundle<TPoolClass, WaldeGrantCapabilities<TGrant, 'user-pool', TPoolClass>>
  >;
};

/**
 * The handler client type helpers name in their parameter annotations:
 * `WaldeCloud<[typeof ArticlesRead]>` or
 * `WaldeCloud<[WaldeStoreGrant<typeof ArticlesStore, 'read'>]>`.
 */
export type WaldeCloud<TGrants extends readonly WaldeAnyGrant[]> = WaldeGrantedCloud<TGrants[number]>;
