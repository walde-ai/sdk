import type {
  WaldeUserPoolAttributeValues,
  WaldeUserPoolClass,
  WaldeUserPoolGroupName,
  WaldeUserPoolRegistry,
} from './user-pool';

type IsExactType<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)
    ? true
    : false;

type RegisteredPoolsOf<TRegistry> = TRegistry extends { pools: infer P }
  ? P extends Record<string, WaldeUserPoolClass>
    ? P
    : Record<never, never>
  : Record<never, never>;

export type RegisteredDefaultClassOf<TRegistry> = TRegistry extends { default: infer D }
  ? D extends WaldeUserPoolClass
    ? D
    : never
  : never;

export type DefaultUserPoolClassFrom<TRegistry> = RegisteredDefaultClassOf<TRegistry>;

export type DefaultUserPoolGroupsFrom<TRegistry> =
  [RegisteredDefaultClassOf<TRegistry>] extends [never]
    ? never
    : WaldeUserPoolGroupName<RegisteredDefaultClassOf<TRegistry>>;

export type PoolNameForClassFrom<TRegistry, TClass extends WaldeUserPoolClass> = {
  [K in UserPoolNameFrom<TRegistry>]: IsExactType<
    RegisteredPoolsOf<TRegistry>[K],
    TClass
  > extends true
    ? K
    : never;
}[UserPoolNameFrom<TRegistry>] extends infer TFound
  ? [TFound] extends [never]
    ? string
    : TFound
  : string;

export type UserPoolNameFrom<TRegistry> = Extract<keyof RegisteredPoolsOf<TRegistry>, string>;

export type DefaultUserPoolNameFrom<TRegistry> = [RegisteredDefaultClassOf<TRegistry>] extends [never]
  ? never
  : {
      [K in UserPoolNameFrom<TRegistry>]: IsExactType<
        RegisteredPoolsOf<TRegistry>[K],
        RegisteredDefaultClassOf<TRegistry>
      > extends true
        ? K
        : never;
    }[UserPoolNameFrom<TRegistry>];

type PoolClassByNameFrom<TRegistry, P extends string> = P extends UserPoolNameFrom<TRegistry>
  ? RegisteredPoolsOf<TRegistry>[P]
  : never;

export type UserPoolGroupsFrom<TRegistry, P extends string> =
  PoolClassByNameFrom<TRegistry, P> extends infer TClass
    ? [TClass] extends [never]
      ? never
      : TClass extends WaldeUserPoolClass
        ? WaldeUserPoolGroupName<TClass>
        : never
    : never;

export type UserPoolAttributesFrom<TRegistry, P extends string> =
  PoolClassByNameFrom<TRegistry, P> extends infer TClass
    ? [TClass] extends [never]
      ? Readonly<Record<never, never>>
      : TClass extends WaldeUserPoolClass
        ? WaldeUserPoolAttributeValues<TClass>
        : Readonly<Record<never, never>>
    : Readonly<Record<never, never>>;

/**
 * Union of declared kebab-case user pool names from `WaldeUserPoolRegistry`,
 * or `never` when a project declares no user pools.
 */
export type UserPoolName = UserPoolNameFrom<WaldeUserPoolRegistry>;

/**
 * The kebab-case name of the default user pool from `WaldeUserPoolRegistry`,
 * or `never` when a project declares no user pools.
 */
export type DefaultUserPoolName = DefaultUserPoolNameFrom<WaldeUserPoolRegistry>;

/**
 * Union of declared group names for pool `P`, or `never` when `P` declares no
 * groups or no pools are registered.
 */
export type UserPoolGroups<P extends string> = UserPoolGroupsFrom<WaldeUserPoolRegistry, P>;

/**
 * The default user pool class from `WaldeUserPoolRegistry`, or `never` when a
 * project declares no user pools.
 */
export type DefaultUserPoolClass = DefaultUserPoolClassFrom<WaldeUserPoolRegistry>;

/**
 * Union of declared group names of the default user pool from
 * `WaldeUserPoolRegistry`, or `never` when no default pool or groups exist.
 */
export type DefaultUserPoolGroups = DefaultUserPoolGroupsFrom<WaldeUserPoolRegistry>;

/**
 * Resolves a pool class to its kebab-case name in `WaldeUserPoolRegistry`, or
 * `string` when the class is not registered.
 */
export type PoolNameForClass<TClass extends WaldeUserPoolClass> = PoolNameForClassFrom<
  WaldeUserPoolRegistry,
  TClass
>;

/**
 * Frozen read shape of custom attributes for pool `P` (required attributes as
 * direct values, optional attributes as `Option<T>`).
 */
export type UserPoolAttributes<P extends string> = UserPoolAttributesFrom<WaldeUserPoolRegistry, P>;
