const WALDE_USER_GROUP_BRAND: unique symbol = Symbol('WaldeUserGroup');

/**
 * Frozen descriptor for one permission group declared on a `WaldeUserPool`.
 * Every group has termination protection enabled unless `.unprotected()` is called.
 */
export interface WaldeUserGroupDefinition<TProtected extends boolean = boolean> {
  readonly terminationProtection: TProtected;
  unprotected(): WaldeUserGroupDefinition<false>;
}

interface BrandedWaldeUserGroupDefinition<TProtected extends boolean>
  extends WaldeUserGroupDefinition<TProtected> {
  readonly [WALDE_USER_GROUP_BRAND]: true;
}

function createGroupDefinition<TProtected extends boolean>(
  terminationProtection: TProtected,
): WaldeUserGroupDefinition<TProtected> {
  const descriptor: BrandedWaldeUserGroupDefinition<TProtected> = {
    [WALDE_USER_GROUP_BRAND]: true,
    terminationProtection,
    unprotected(): WaldeUserGroupDefinition<false> {
      return UNPROTECTED_GROUP;
    },
  };
  return Object.freeze(descriptor);
}

const UNPROTECTED_GROUP: WaldeUserGroupDefinition<false> = createGroupDefinition(false);
const PROTECTED_GROUP: WaldeUserGroupDefinition<true> = createGroupDefinition(true);

/**
 * Runtime guard identifying descriptors produced by `WaldeUserGroup.group()`.
 */
export function isWaldeUserGroupDefinition(
  value: unknown,
): value is WaldeUserGroupDefinition<boolean> {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<symbol, unknown>)[WALDE_USER_GROUP_BRAND] === true &&
    typeof (value as { terminationProtection?: unknown }).terminationProtection === 'boolean'
  );
}

/**
 * Builder for permission groups declared in a `WaldeUserPool`'s `static readonly groups`.
 */
export class WaldeUserGroup {
  static group(): WaldeUserGroupDefinition<true> {
    return PROTECTED_GROUP;
  }
}
