import type { Option, Result } from '@/std';
import type {
  PoolUser,
  RequiredUserPoolAttributeKeys,
  UserPoolIdentity,
  UserPoolPage,
  UserPoolProfile,
} from '@/sdk/domain/entities/pool-user';
import type { WaldeUserPoolClass, WaldeUserPoolGroupName } from '@/sdk/domain/entities/user-pool';
import type { UserPoolCapability } from '@/sdk/domain/entities/user-pool-grant';
import type { WaldeError } from '@/sdk/domain/errors';
import type { SiteUserAccountOperations } from './site-user-account-operations';

/**
 * Terminal resolvable future shape shared by user-pool backend operations.
 */
export interface WaldeUserPoolResolvable<T> {
  resolve(): Promise<Result<T, WaldeError>>;
}

/**
 * Paginated listing chain returned by `userPool(...).users()` and
 * `userPool(...).group(name).users()`.
 */
export interface WaldeUserPoolListOperation<TPool extends WaldeUserPoolClass> {
  limit(limit: number): WaldeUserPoolListOperation<TPool>;
  cursor(cursor: string): WaldeUserPoolListOperation<TPool>;
  resolve(): Promise<Result<UserPoolPage<TPool>, WaldeError>>;
}

type CapabilityMethodName<C extends UserPoolCapability> =
  C extends 'read'
    ? 'read'
    : C extends 'invite'
      ? 'invite'
      : C extends 'update-profile'
        ? 'updateProfile'
        : C extends 'manage-groups'
          ? 'manageGroups'
          : C extends 'suspend'
            ? 'suspend'
            : C extends 'revoke-sessions'
              ? 'revokeSessions'
              : C extends 'reset-password'
                ? 'resetPassword'
                : C extends 'delete'
                  ? 'delete'
                  : C extends 'link-accounts'
                    ? 'linkAccounts'
                    : never;

type AppendMethod<TAcc extends string, TMethod extends string> =
  TAcc extends '' ? TMethod : `${TAcc}().${TMethod}`;

type JoinMissingMethods<
  TMissing extends UserPoolCapability,
  TList extends readonly UserPoolCapability[] = [
    'read',
    'invite',
    'update-profile',
    'manage-groups',
    'suspend',
    'revoke-sessions',
    'reset-password',
    'delete',
    'link-accounts',
  ],
  TAcc extends string = '',
> = TList extends readonly [
  infer THead extends UserPoolCapability,
  ...infer TTail extends readonly UserPoolCapability[],
]
  ? THead extends TMissing
    ? JoinMissingMethods<TMissing, TTail, AppendMethod<TAcc, CapabilityMethodName<THead>>>
    : JoinMissingMethods<TMissing, TTail, TAcc>
  : TAcc;

type MissingUserPoolPermission<TMissing extends UserPoolCapability> = (
  this: `missing permission: add .grant().${JoinMissingMethods<TMissing>}() for this user pool to readonly permissions`,
  ...args: never[]
) => unknown;

type MissingRequiredAttributesVerb = (
  this: 'missing required custom attribute: pass every required attribute of this user pool to profile({ attributes }) before create()',
  ...args: never[]
) => unknown;

type ProvidedAttributeKeys<TProfile> = TProfile extends { readonly attributes?: infer TAttrs }
  ? [NonNullable<TAttrs>] extends [never]
    ? never
    : {
        [K in keyof NonNullable<TAttrs>]: undefined extends NonNullable<TAttrs>[K] ? never : K;
      }[keyof NonNullable<TAttrs>] &
        string
  : never;

type IdentitySelectorOf<TIdentity extends UserPoolIdentity> =
  TIdentity extends { readonly email: string } ? 'email' : 'id';

/**
 * Covariant verb bundle precomputed once from `TGranted`. Every nested future
 * type (`User`, `UserDraft`, `UserGroup`, `Group`) carries only covariant verb
 * types — never `TGranted` itself — so TypeScript proves superset-to-subset
 * `WaldeCloud<[...grants]>` assignability cleanly across every helper.
 */
interface UserPoolVerbBundle {
  readonly get: unknown;
  readonly list: unknown;
  readonly create: unknown;
  readonly createWithGroups: unknown;
  readonly updateByEmail: unknown;
  readonly updateById: unknown;
  readonly manageGroupByEmail: unknown;
  readonly manageGroupById: unknown;
  readonly suspendByEmail: unknown;
  readonly suspendById: unknown;
  readonly revokeByEmail: unknown;
  readonly revokeById: unknown;
  readonly resetByEmail: unknown;
  readonly resetById: unknown;
  readonly deleteByEmail: unknown;
  readonly deleteById: unknown;
  readonly linkedAccounts: unknown;
}

type UserPoolSingleVerbCap = {
  readonly get: 'read';
  readonly list: 'read';
  readonly create: 'invite';
  readonly updateByEmail: 'update-profile';
  readonly manageGroupByEmail: 'manage-groups';
  readonly suspendByEmail: 'suspend';
  readonly revokeByEmail: 'revoke-sessions';
  readonly resetByEmail: 'reset-password';
  readonly deleteByEmail: 'delete';
  readonly linkedAccounts: 'link-accounts';
};

type UserPoolSingleVerbFns<TPool extends WaldeUserPoolClass> = {
  readonly get: () => WaldeUserPoolResolvable<Option<PoolUser<TPool>>>;
  readonly list: () => WaldeUserPoolListOperation<TPool>;
  readonly create: () => WaldeUserPoolResolvable<PoolUser<TPool>>;
  readonly updateByEmail: () => WaldeUserPoolResolvable<void>;
  readonly manageGroupByEmail: () => WaldeUserPoolResolvable<void>;
  readonly suspendByEmail: () => WaldeUserPoolResolvable<void>;
  readonly revokeByEmail: () => WaldeUserPoolResolvable<void>;
  readonly resetByEmail: () => WaldeUserPoolResolvable<void>;
  readonly deleteByEmail: () => WaldeUserPoolResolvable<void>;
  readonly linkedAccounts: () => SiteUserAccountOperations;
};

type UserPoolPairVerbCap = {
  readonly createWithGroups: readonly ['invite', 'manage-groups'];
  readonly updateById: readonly ['read', 'update-profile'];
  readonly manageGroupById: readonly ['read', 'manage-groups'];
  readonly suspendById: readonly ['read', 'suspend'];
  readonly revokeById: readonly ['read', 'revoke-sessions'];
  readonly resetById: readonly ['read', 'reset-password'];
  readonly deleteById: readonly ['read', 'delete'];
};

type UserPoolPairVerbFns<TPool extends WaldeUserPoolClass> = {
  readonly createWithGroups: () => WaldeUserPoolResolvable<PoolUser<TPool>>;
  readonly updateById: () => WaldeUserPoolResolvable<void>;
  readonly manageGroupById: () => WaldeUserPoolResolvable<void>;
  readonly suspendById: () => WaldeUserPoolResolvable<void>;
  readonly revokeById: () => WaldeUserPoolResolvable<void>;
  readonly resetById: () => WaldeUserPoolResolvable<void>;
  readonly deleteById: () => WaldeUserPoolResolvable<void>;
};

type BuildSingleVerbs<
  TPool extends WaldeUserPoolClass,
  TGranted extends UserPoolCapability,
> = {
  [K in keyof UserPoolSingleVerbCap]: UserPoolSingleVerbCap[K] extends TGranted
    ? UserPoolSingleVerbFns<TPool>[K]
    : MissingUserPoolPermission<UserPoolSingleVerbCap[K]>;
};

type BuildPairVerbs<
  TPool extends WaldeUserPoolClass,
  TGranted extends UserPoolCapability,
> = {
  [K in keyof UserPoolPairVerbCap]: UserPoolPairVerbCap[K][0] extends TGranted
    ? UserPoolPairVerbCap[K][1] extends TGranted
      ? UserPoolPairVerbFns<TPool>[K]
      : MissingUserPoolPermission<UserPoolPairVerbCap[K][number]>
    : MissingUserPoolPermission<UserPoolPairVerbCap[K][number]>;
};

export type BuildUserPoolVerbBundle<
  TPool extends WaldeUserPoolClass,
  TGranted extends UserPoolCapability,
> = BuildSingleVerbs<TPool, TGranted> & BuildPairVerbs<TPool, TGranted>;

/**
 * Group listing surface returned by `userPool(...).group(name)`.
 */
export type WaldeGrantedUserPoolGroup<TUsers> = {
  readonly users: TUsers;
};

/**
 * Membership mutation surface returned by `user(...).group(name)`.
 */
export type WaldeGrantedUserPoolUserGroup<TVerb> = {
  readonly add: TVerb;
  readonly remove: TVerb;
};

/**
 * Draft surface returned by `profile(...)` and `groups(...)`.
 */
export type WaldeGrantedUserPoolUserDraft<
  TPool extends WaldeUserPoolClass,
  TVerbs extends UserPoolVerbBundle,
  TSelector extends 'email' | 'id',
  TProvidedAttrs extends string,
  THasGroups extends boolean,
> = {
  profile<const TProfile extends UserPoolProfile<TPool>>(
    values: TProfile,
  ): WaldeGrantedUserPoolUserDraft<
    TPool,
    TVerbs,
    TSelector,
    TProvidedAttrs | ProvidedAttributeKeys<TProfile>,
    THasGroups
  >;
} & ('id' extends TSelector
  ? {}
  : {
      groups(
        ...names: [WaldeUserPoolGroupName<TPool>, ...WaldeUserPoolGroupName<TPool>[]]
      ): WaldeGrantedUserPoolUserDraft<TPool, TVerbs, 'email', TProvidedAttrs, true>;
      readonly create: [Exclude<RequiredUserPoolAttributeKeys<TPool>, TProvidedAttrs>] extends [
        never,
      ]
        ? THasGroups extends true
          ? TVerbs['createWithGroups']
          : TVerbs['create']
        : MissingRequiredAttributesVerb;
    }) &
  (THasGroups extends true
    ? {}
    : {
        readonly update: 'id' extends TSelector ? TVerbs['updateById'] : TVerbs['updateByEmail'];
      });

/**
 * User administration surface returned by `userPool(...).user(identity)`.
 */
export type WaldeGrantedUserPoolUser<
  TPool extends WaldeUserPoolClass,
  TVerbs extends UserPoolVerbBundle,
  TSelector extends 'email' | 'id',
> = {
  readonly get: TVerbs['get'];
  readonly disable: 'id' extends TSelector ? TVerbs['suspendById'] : TVerbs['suspendByEmail'];
  readonly enable: 'id' extends TSelector ? TVerbs['suspendById'] : TVerbs['suspendByEmail'];
  readonly signOut: 'id' extends TSelector ? TVerbs['revokeById'] : TVerbs['revokeByEmail'];
  readonly resetPassword: 'id' extends TSelector ? TVerbs['resetById'] : TVerbs['resetByEmail'];
  readonly delete: 'id' extends TSelector ? TVerbs['deleteById'] : TVerbs['deleteByEmail'];
  /** The accounts of the user on WhatsApp and Telegram. An id needs no `read()` here, because the platform looks the user up. */
  readonly linkedAccounts: TVerbs['linkedAccounts'];
  group(
    name: WaldeUserPoolGroupName<TPool>,
  ): WaldeGrantedUserPoolUserGroup<
    'id' extends TSelector ? TVerbs['manageGroupById'] : TVerbs['manageGroupByEmail']
  >;
  profile<const TProfile extends UserPoolProfile<TPool>>(
    values: TProfile,
  ): WaldeGrantedUserPoolUserDraft<
    TPool,
    TVerbs,
    TSelector,
    ProvidedAttributeKeys<TProfile>,
    false
  >;
} & ('id' extends TSelector
  ? {}
  : {
      groups(
        ...names: [WaldeUserPoolGroupName<TPool>, ...WaldeUserPoolGroupName<TPool>[]]
      ): WaldeGrantedUserPoolUserDraft<TPool, TVerbs, 'email', never, true>;
      readonly create: [Exclude<RequiredUserPoolAttributeKeys<TPool>, never>] extends [never]
        ? TVerbs['create']
        : MissingRequiredAttributesVerb;
    });

export type WaldeGrantedUserPoolFromBundle<
  TPool extends WaldeUserPoolClass,
  TVerbs extends UserPoolVerbBundle,
> = {
  readonly users: TVerbs['list'];
  user<TIdentity extends UserPoolIdentity>(
    identity: TIdentity,
  ): WaldeGrantedUserPoolUser<TPool, TVerbs, IdentitySelectorOf<TIdentity>>;
  group(name: WaldeUserPoolGroupName<TPool>): WaldeGrantedUserPoolGroup<TVerbs['list']>;
};

/**
 * Capability-gated backend user-pool surface returned by
 * `this.cloud().userPool(PoolClass)`.
 */
export type WaldeGrantedUserPool<
  TPool extends WaldeUserPoolClass,
  TGranted extends UserPoolCapability,
> = WaldeGrantedUserPoolFromBundle<TPool, BuildUserPoolVerbBundle<TPool, TGranted>>;

/**
 * Runtime (un-gated) shape returned by `IWaldeHandlerCloud.userPool(...)`.
 * The compile-time `WaldeGrantedCloud` narrows this surface to the handler's
 * granted capabilities; the runtime guard enforces the same rules on every
 * operation.
 */
export type WaldeUserPoolOperations<TPool extends WaldeUserPoolClass> = WaldeGrantedUserPool<
  TPool,
  UserPoolCapability
>;
