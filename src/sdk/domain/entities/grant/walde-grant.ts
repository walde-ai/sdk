declare const WALDE_GRANT_BRAND: unique symbol;

/**
 * Abstract base class of every resource grant declared in a Cloud API
 * handler's `readonly permissions` array.
 *
 * Grants are constructed only through a resource class's static `grant()`
 * method (for example `LeadsStore.grant().read().write()`). The type-only
 * invariant brand prevents TypeScript's subtype reduction from collapsing
 * distinct grants in an array literal and prevents a store class with a
 * literal partition key from matching one with a wide string key.
 */
export abstract class WaldeGrant<
  TKind extends string,
  TResource,
  TCapability extends string,
> {
  declare readonly [WALDE_GRANT_BRAND]: {
    readonly resource: (resource: TResource) => TResource;
    readonly capability: (capability: TCapability) => TCapability;
  };

  public readonly capabilities: readonly TCapability[];

  protected constructor(
    public readonly kind: TKind,
    public readonly resource: TResource,
    capabilities: readonly TCapability[],
  ) {
    this.capabilities = Object.freeze([...capabilities]);
  }
}

/**
 * The widest grant type. Because `WaldeGrant` carries an invariant brand over
 * its resource and capability type parameters, `any` is required here (plus
 * the `never` capability branch so a bare `.grant()` before any capability
 * call stays assignable to `readonly permissions`, since `any` is not
 * assignable to `never` in TypeScript).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WaldeAnyGrant = WaldeGrant<string, any, any> | WaldeGrant<string, any, never>;
