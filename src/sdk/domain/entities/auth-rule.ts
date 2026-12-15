import type { Option } from '@/std';
import type {
  WaldeUserPoolClass,
  WaldeUserPoolGroupName,
  WaldeUserPoolRegistry,
} from './user-pool';
import type {
  DefaultUserPoolClassFrom,
  DefaultUserPoolGroups,
} from './user-pool-auth-types';
import type { WaldeUser } from './auth/walde-user';

/**
 * Shared brand symbol stamping every frozen rule object built by `WaldeAuth`
 * (and the internal default marker on `WaldeApi`). Uses `Symbol.for` so a
 * second copy of `@walde.ai/sdk` in a bundle recognizes rules identically.
 */
export const WALDE_AUTH_RULE_BRAND: unique symbol = Symbol.for(
  '@walde.ai/sdk/auth-rule',
) as never;

export const WALDE_AUTH_DEFAULT_POOL = 'default' as const;

export type WaldeAuthPoolTarget = typeof WALDE_AUTH_DEFAULT_POOL | WaldeUserPoolClass;

export interface WaldeAuthPublicRule {
  readonly [WALDE_AUTH_RULE_BRAND]: true;
  readonly kind: 'public';
}

export interface WaldeAuthOptionalRule<
  TPool extends WaldeAuthPoolTarget = WaldeAuthPoolTarget,
> {
  readonly [WALDE_AUTH_RULE_BRAND]: true;
  readonly kind: 'optional';
  readonly pool: TPool;
}

export interface WaldeAuthGroupsRule<
  TPool extends WaldeAuthPoolTarget = WaldeAuthPoolTarget,
  TGroup extends string = string,
> {
  readonly [WALDE_AUTH_RULE_BRAND]: true;
  readonly kind: 'groups';
  readonly pool: TPool;
  readonly groups: readonly TGroup[];
}

export interface WaldeAuthAllGroupsRule<
  TPool extends WaldeAuthPoolTarget = WaldeAuthPoolTarget,
  TGroup extends string = string,
> {
  readonly [WALDE_AUTH_RULE_BRAND]: true;
  readonly kind: 'all-groups';
  readonly pool: TPool;
  readonly groups: readonly TGroup[];
}

export interface WaldeAuthUsersRule<
  TPool extends WaldeAuthPoolTarget = WaldeAuthPoolTarget,
> {
  readonly [WALDE_AUTH_RULE_BRAND]: true;
  readonly kind: 'users';
  readonly pool: TPool;
  readonly users: readonly string[];
}

export interface WaldeAuthPoolRule<
  TPool extends WaldeUserPoolClass = WaldeUserPoolClass,
> {
  readonly [WALDE_AUTH_RULE_BRAND]: true;
  readonly kind: 'pool';
  readonly pool: TPool;
  optional(): WaldeAuthOptionalRule<TPool>;
  groups<
    TFirst extends WaldeUserPoolGroupName<TPool>,
    TRest extends readonly WaldeUserPoolGroupName<TPool>[],
  >(
    first: TFirst,
    ...rest: TRest
  ): WaldeAuthGroupsRule<TPool, TFirst | TRest[number]>;
  allGroups<
    TFirst extends WaldeUserPoolGroupName<TPool>,
    TRest extends readonly WaldeUserPoolGroupName<TPool>[],
  >(
    first: TFirst,
    ...rest: TRest
  ): WaldeAuthAllGroupsRule<TPool, TFirst | TRest[number]>;
  users(first: string, ...rest: readonly string[]): WaldeAuthUsersRule<TPool>;
}

export type WaldeAuthBranchRule =
  | WaldeAuthPoolRule<WaldeUserPoolClass>
  | WaldeAuthGroupsRule<WaldeAuthPoolTarget, string>
  | WaldeAuthAllGroupsRule<WaldeAuthPoolTarget, string>
  | WaldeAuthUsersRule<WaldeAuthPoolTarget>;

export interface WaldeAuthAnyOfRule<
  TBranches extends readonly WaldeAuthBranchRule[] = readonly WaldeAuthBranchRule[],
> {
  readonly [WALDE_AUTH_RULE_BRAND]: true;
  readonly kind: 'any-of';
  readonly branches: TBranches;
}

export type WaldeAuthRule =
  | WaldeAuthPublicRule
  | WaldeAuthOptionalRule<WaldeAuthPoolTarget>
  | WaldeAuthPoolRule<WaldeUserPoolClass>
  | WaldeAuthGroupsRule<WaldeAuthPoolTarget, string>
  | WaldeAuthAllGroupsRule<WaldeAuthPoolTarget, string>
  | WaldeAuthUsersRule<WaldeAuthPoolTarget>
  | WaldeAuthAnyOfRule<readonly WaldeAuthBranchRule[]>;

/**
 * Package-internal default marker stored on `WaldeApi.auth` when a subclass
 * does not override `auth`. Typed as the wide `WaldeAuthRule` on the base
 * class so subclasses may assign any concrete builder output while
 * `this.user()` detects the un-overridden wide type.
 */
export interface WaldeAuthDefaultMarker {
  readonly [WALDE_AUTH_RULE_BRAND]: true;
  readonly kind: 'default';
}

export const DEFAULT_API_AUTH_RULE: WaldeAuthRule = Object.freeze({
  [WALDE_AUTH_RULE_BRAND]: true as const,
  kind: 'default' as const,
}) as unknown as WaldeAuthRule;

export function isDefaultAuthRule(value: unknown): value is WaldeAuthDefaultMarker {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<PropertyKey, unknown>)[WALDE_AUTH_RULE_BRAND] === true &&
    (value as { kind?: unknown }).kind === 'default'
  );
}

export function isWaldeAuthRule(value: unknown): value is WaldeAuthRule {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<PropertyKey, unknown>;
  if (record[WALDE_AUTH_RULE_BRAND] !== true) {
    return false;
  }
  const kind = record['kind'];
  return (
    kind === 'public' ||
    kind === 'optional' ||
    kind === 'pool' ||
    kind === 'groups' ||
    kind === 'all-groups' ||
    kind === 'users' ||
    kind === 'any-of'
  );
}

type ResolvePoolClass<TPool extends WaldeAuthPoolTarget, TRegistry> =
  TPool extends typeof WALDE_AUTH_DEFAULT_POOL
    ? DefaultUserPoolClassFrom<TRegistry>
    : TPool extends WaldeUserPoolClass
      ? TPool
      : never;

type UserForPoolClass<TClass> =
  [TClass] extends [never]
    ? never
    : TClass extends WaldeUserPoolClass
      ? WaldeUser<TClass>
      : never;

type BranchUserFor<TBranch, TRegistry> =
  TBranch extends WaldeAuthPoolRule<infer TPool>
    ? UserForPoolClass<ResolvePoolClass<TPool, TRegistry>>
    : TBranch extends WaldeAuthGroupsRule<infer TPool, string>
      ? UserForPoolClass<ResolvePoolClass<TPool, TRegistry>>
      : TBranch extends WaldeAuthAllGroupsRule<infer TPool, string>
        ? UserForPoolClass<ResolvePoolClass<TPool, TRegistry>>
        : TBranch extends WaldeAuthUsersRule<infer TPool>
          ? UserForPoolClass<ResolvePoolClass<TPool, TRegistry>>
          : never;

/**
 * Computes the return type of `this.user()` inside a `WaldeApi` subclass from
 * its `auth` member and a user-pool registry shape.
 */
export type WaldeApiUserFrom<TAuth extends WaldeAuthRule, TRegistry> =
  [WaldeAuthRule] extends [TAuth]
    ? UserForPoolClass<DefaultUserPoolClassFrom<TRegistry>>
    : TAuth extends WaldeAuthPublicRule
      ? never
      : TAuth extends WaldeAuthOptionalRule<infer TPool>
        ? [ResolvePoolClass<TPool, TRegistry>] extends [never]
          ? never
          : Option<UserForPoolClass<ResolvePoolClass<TPool, TRegistry>>>
        : TAuth extends WaldeAuthAnyOfRule<infer TBranches>
          ? BranchUserFor<TBranches[number], TRegistry>
          : BranchUserFor<TAuth, TRegistry>;

/**
 * Return type of `this.user()` on a `WaldeApi` subclass using the project's
 * augmented `WaldeUserPoolRegistry`.
 */
export type WaldeApiUser<TAuth extends WaldeAuthRule> = WaldeApiUserFrom<
  TAuth,
  WaldeUserPoolRegistry
>;

function makeOptionalRule<TPool extends WaldeAuthPoolTarget>(
  pool: TPool,
): WaldeAuthOptionalRule<TPool> {
  return Object.freeze({
    [WALDE_AUTH_RULE_BRAND]: true as const,
    kind: 'optional' as const,
    pool,
  });
}

function makeGroupsRule<TPool extends WaldeAuthPoolTarget, TGroup extends string>(
  pool: TPool,
  names: readonly TGroup[],
): WaldeAuthGroupsRule<TPool, TGroup> {
  return Object.freeze({
    [WALDE_AUTH_RULE_BRAND]: true as const,
    kind: 'groups' as const,
    pool,
    groups: Object.freeze([...names]),
  });
}

function makeAllGroupsRule<TPool extends WaldeAuthPoolTarget, TGroup extends string>(
  pool: TPool,
  names: readonly TGroup[],
): WaldeAuthAllGroupsRule<TPool, TGroup> {
  return Object.freeze({
    [WALDE_AUTH_RULE_BRAND]: true as const,
    kind: 'all-groups' as const,
    pool,
    groups: Object.freeze([...names]),
  });
}

function makeUsersRule<TPool extends WaldeAuthPoolTarget>(
  pool: TPool,
  identifiers: readonly string[],
): WaldeAuthUsersRule<TPool> {
  return Object.freeze({
    [WALDE_AUTH_RULE_BRAND]: true as const,
    kind: 'users' as const,
    pool,
    users: Object.freeze([...identifiers]),
  });
}

/**
 * Static builder for Cloud API `readonly auth` declarations. Every method
 * returns a frozen plain rule object with zero Node or runtime dependencies.
 */
export class WaldeAuth {
  static public(): WaldeAuthPublicRule {
    return Object.freeze({
      [WALDE_AUTH_RULE_BRAND]: true as const,
      kind: 'public' as const,
    });
  }

  static optional(): WaldeAuthOptionalRule<typeof WALDE_AUTH_DEFAULT_POOL> {
    return makeOptionalRule(WALDE_AUTH_DEFAULT_POOL);
  }

  static groups<
    TFirst extends DefaultUserPoolGroups,
    TRest extends readonly DefaultUserPoolGroups[],
  >(
    first: TFirst,
    ...rest: TRest
  ): WaldeAuthGroupsRule<typeof WALDE_AUTH_DEFAULT_POOL, TFirst | TRest[number]> {
    const names = (arguments.length === 0 ? [] : [first, ...rest]) as readonly (
      | TFirst
      | TRest[number]
    )[];
    return makeGroupsRule(WALDE_AUTH_DEFAULT_POOL, names);
  }

  static allGroups<
    TFirst extends DefaultUserPoolGroups,
    TRest extends readonly DefaultUserPoolGroups[],
  >(
    first: TFirst,
    ...rest: TRest
  ): WaldeAuthAllGroupsRule<typeof WALDE_AUTH_DEFAULT_POOL, TFirst | TRest[number]> {
    const names = (arguments.length === 0 ? [] : [first, ...rest]) as readonly (
      | TFirst
      | TRest[number]
    )[];
    return makeAllGroupsRule(WALDE_AUTH_DEFAULT_POOL, names);
  }

  static users(
    first: string,
    ...rest: readonly string[]
  ): WaldeAuthUsersRule<typeof WALDE_AUTH_DEFAULT_POOL> {
    const identifiers = arguments.length === 0 ? [] : [first, ...rest];
    return makeUsersRule(WALDE_AUTH_DEFAULT_POOL, identifiers);
  }

  static pool<TPool extends WaldeUserPoolClass>(poolClass: TPool): WaldeAuthPoolRule<TPool> {
    return Object.freeze({
      [WALDE_AUTH_RULE_BRAND]: true as const,
      kind: 'pool' as const,
      pool: poolClass,
      optional(): WaldeAuthOptionalRule<TPool> {
        return makeOptionalRule(poolClass);
      },
      groups<
        TFirst extends WaldeUserPoolGroupName<TPool>,
        TRest extends readonly WaldeUserPoolGroupName<TPool>[],
      >(
        first: TFirst,
        ...rest: TRest
      ): WaldeAuthGroupsRule<TPool, TFirst | TRest[number]> {
        const names = (arguments.length === 0 ? [] : [first, ...rest]) as readonly (
          | TFirst
          | TRest[number]
        )[];
        return makeGroupsRule(poolClass, names);
      },
      allGroups<
        TFirst extends WaldeUserPoolGroupName<TPool>,
        TRest extends readonly WaldeUserPoolGroupName<TPool>[],
      >(
        first: TFirst,
        ...rest: TRest
      ): WaldeAuthAllGroupsRule<TPool, TFirst | TRest[number]> {
        const names = (arguments.length === 0 ? [] : [first, ...rest]) as readonly (
          | TFirst
          | TRest[number]
        )[];
        return makeAllGroupsRule(poolClass, names);
      },
      users(first: string, ...rest: readonly string[]): WaldeAuthUsersRule<TPool> {
        const identifiers = arguments.length === 0 ? [] : [first, ...rest];
        return makeUsersRule(poolClass, identifiers);
      },
    });
  }

  static anyOf<
    TFirst extends WaldeAuthBranchRule,
    TSecond extends WaldeAuthBranchRule,
    TRest extends readonly WaldeAuthBranchRule[],
  >(
    first: TFirst,
    second: TSecond,
    ...rest: TRest
  ): WaldeAuthAnyOfRule<readonly [TFirst, TSecond, ...TRest]> {
    const list: WaldeAuthBranchRule[] = [];
    for (let i = 0; i < arguments.length; i += 1) {
      list.push(arguments[i] as WaldeAuthBranchRule);
    }
    return Object.freeze({
      [WALDE_AUTH_RULE_BRAND]: true as const,
      kind: 'any-of' as const,
      branches: Object.freeze(list) as unknown as readonly [TFirst, TSecond, ...TRest],
    });
  }
}
