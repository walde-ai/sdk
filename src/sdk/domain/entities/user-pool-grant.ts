import { WaldeGrant } from './grant/walde-grant';
import { pascalToKebab } from './resource-names';
import type { WaldeUserPoolClass } from './user-pool';

/**
 * The grant kind string for Walde user pools.
 */
export const USER_POOL_GRANT_KIND_NAME = 'user-pool' as const;

/**
 * The nine capabilities a user-pool grant offers, by wire name.
 */
export type UserPoolCapability =
  | 'read'
  | 'invite'
  | 'update-profile'
  | 'manage-groups'
  | 'suspend'
  | 'revoke-sessions'
  | 'reset-password'
  | 'delete'
  | 'link-accounts';

/**
 * Canonical order of user-pool capabilities. Single source for grant sorting,
 * descriptor serialization, compile-time refusal chains, runtime guard messages,
 * and IAM policy planning.
 */
export const USER_POOL_CAPABILITIES: readonly UserPoolCapability[] = Object.freeze([
  'read',
  'invite',
  'update-profile',
  'manage-groups',
  'suspend',
  'revoke-sessions',
  'reset-password',
  'delete',
  'link-accounts',
]);

/**
 * Maps each capability wire name to its fluent builder method name on
 * `WaldeUserPoolGrant`.
 */
export const USER_POOL_CAPABILITY_METHODS: Readonly<Record<UserPoolCapability, string>> = Object.freeze({
  read: 'read',
  invite: 'invite',
  'update-profile': 'updateProfile',
  'manage-groups': 'manageGroups',
  suspend: 'suspend',
  'revoke-sessions': 'revokeSessions',
  'reset-password': 'resetPassword',
  delete: 'delete',
  'link-accounts': 'linkAccounts',
});

/**
 * Maps each capability wire name to the exact Cognito IAM actions it unlocks
 * on the target user pool ARN (13 actions total, no extra actions).
 * `link-accounts` has none: the task asks the platform, which checks the grant.
 */
export const USER_POOL_CAPABILITY_IAM_ACTIONS: Readonly<Record<UserPoolCapability, readonly string[]>> =
  Object.freeze({
    read: Object.freeze([
      'cognito-idp:AdminGetUser',
      'cognito-idp:AdminListGroupsForUser',
      'cognito-idp:ListUsers',
      'cognito-idp:ListUsersInGroup',
    ]),
    invite: Object.freeze(['cognito-idp:AdminCreateUser']),
    'update-profile': Object.freeze(['cognito-idp:AdminUpdateUserAttributes']),
    'manage-groups': Object.freeze([
      'cognito-idp:AdminAddUserToGroup',
      'cognito-idp:AdminRemoveUserFromGroup',
    ]),
    suspend: Object.freeze([
      'cognito-idp:AdminDisableUser',
      'cognito-idp:AdminEnableUser',
    ]),
    'revoke-sessions': Object.freeze(['cognito-idp:AdminUserGlobalSignOut']),
    'reset-password': Object.freeze(['cognito-idp:AdminResetUserPassword']),
    delete: Object.freeze(['cognito-idp:AdminDeleteUser']),
    'link-accounts': Object.freeze([]),
  });

/**
 * Every backend user-pool operation name.
 */
export type UserPoolOperationName =
  | 'get'
  | 'list'
  | 'group.users'
  | 'create'
  | 'create-with-groups'
  | 'update'
  | 'group.add'
  | 'group.remove'
  | 'disable'
  | 'enable'
  | 'signOut'
  | 'resetPassword'
  | 'delete'
  | 'linkedAccounts';

export interface UserPoolOperationSpec {
  readonly operation: UserPoolOperationName;
  readonly requiredCapabilities: readonly UserPoolCapability[];
  readonly cognitoActions: readonly string[];
}

/**
 * Single source of truth mapping each backend user-pool operation to its
 * required capabilities and underlying Cognito IAM actions.
 */
export const USER_POOL_OPERATIONS_TABLE: Readonly<Record<UserPoolOperationName, UserPoolOperationSpec>> =
  Object.freeze({
    get: Object.freeze({
      operation: 'get' as const,
      requiredCapabilities: Object.freeze(['read'] as readonly UserPoolCapability[]),
      cognitoActions: Object.freeze([
        'cognito-idp:AdminGetUser',
        'cognito-idp:AdminListGroupsForUser',
      ]),
    }),
    list: Object.freeze({
      operation: 'list' as const,
      requiredCapabilities: Object.freeze(['read'] as readonly UserPoolCapability[]),
      cognitoActions: Object.freeze(['cognito-idp:ListUsers']),
    }),
    'group.users': Object.freeze({
      operation: 'group.users' as const,
      requiredCapabilities: Object.freeze(['read'] as readonly UserPoolCapability[]),
      cognitoActions: Object.freeze(['cognito-idp:ListUsersInGroup']),
    }),
    create: Object.freeze({
      operation: 'create' as const,
      requiredCapabilities: Object.freeze(['invite'] as readonly UserPoolCapability[]),
      cognitoActions: Object.freeze(['cognito-idp:AdminCreateUser']),
    }),
    'create-with-groups': Object.freeze({
      operation: 'create-with-groups' as const,
      requiredCapabilities: Object.freeze(['invite', 'manage-groups'] as readonly UserPoolCapability[]),
      cognitoActions: Object.freeze([
        'cognito-idp:AdminCreateUser',
        'cognito-idp:AdminAddUserToGroup',
      ]),
    }),
    update: Object.freeze({
      operation: 'update' as const,
      requiredCapabilities: Object.freeze(['update-profile'] as readonly UserPoolCapability[]),
      cognitoActions: Object.freeze(['cognito-idp:AdminUpdateUserAttributes']),
    }),
    'group.add': Object.freeze({
      operation: 'group.add' as const,
      requiredCapabilities: Object.freeze(['manage-groups'] as readonly UserPoolCapability[]),
      cognitoActions: Object.freeze(['cognito-idp:AdminAddUserToGroup']),
    }),
    'group.remove': Object.freeze({
      operation: 'group.remove' as const,
      requiredCapabilities: Object.freeze(['manage-groups'] as readonly UserPoolCapability[]),
      cognitoActions: Object.freeze(['cognito-idp:AdminRemoveUserFromGroup']),
    }),
    disable: Object.freeze({
      operation: 'disable' as const,
      requiredCapabilities: Object.freeze(['suspend'] as readonly UserPoolCapability[]),
      cognitoActions: Object.freeze(['cognito-idp:AdminDisableUser']),
    }),
    enable: Object.freeze({
      operation: 'enable' as const,
      requiredCapabilities: Object.freeze(['suspend'] as readonly UserPoolCapability[]),
      cognitoActions: Object.freeze(['cognito-idp:AdminEnableUser']),
    }),
    signOut: Object.freeze({
      operation: 'signOut' as const,
      requiredCapabilities: Object.freeze(['revoke-sessions'] as readonly UserPoolCapability[]),
      cognitoActions: Object.freeze(['cognito-idp:AdminUserGlobalSignOut']),
    }),
    resetPassword: Object.freeze({
      operation: 'resetPassword' as const,
      requiredCapabilities: Object.freeze(['reset-password'] as readonly UserPoolCapability[]),
      cognitoActions: Object.freeze(['cognito-idp:AdminResetUserPassword']),
    }),
    delete: Object.freeze({
      operation: 'delete' as const,
      requiredCapabilities: Object.freeze(['delete'] as readonly UserPoolCapability[]),
      cognitoActions: Object.freeze(['cognito-idp:AdminDeleteUser']),
    }),
    linkedAccounts: Object.freeze({
      operation: 'linkedAccounts' as const,
      requiredCapabilities: Object.freeze(['link-accounts'] as readonly UserPoolCapability[]),
      cognitoActions: Object.freeze([]),
    }),
  });

const USER_POOL_CLASS_SUFFIX = 'UserPool';

function canonicalUserPoolCapabilities<TCapability extends UserPoolCapability>(
  capabilities: readonly TCapability[],
): TCapability[] {
  return USER_POOL_CAPABILITIES.filter((capability): capability is TCapability =>
    capabilities.includes(capability as TCapability),
  );
}

function safePoolNameFromClass(resource: unknown): string {
  if (typeof resource !== 'function' || typeof resource.name !== 'string') {
    return '';
  }
  if (!resource.name.endsWith(USER_POOL_CLASS_SUFFIX) || resource.name.length <= USER_POOL_CLASS_SUFFIX.length) {
    return '';
  }
  return pascalToKebab(resource.name.slice(0, -USER_POOL_CLASS_SUFFIX.length));
}

/**
 * Formats a list of capability wire names (in canonical table order) as a
 * chained method suffix for error messages, e.g. `invite().manageGroups()`.
 */
export function formatUserPoolCapabilityChain(capabilities: readonly UserPoolCapability[]): string {
  return canonicalUserPoolCapabilities(capabilities)
    .map((capability): string => `${USER_POOL_CAPABILITY_METHODS[capability]}()`)
    .join('.');
}

/**
 * A frozen grant over a `WaldeUserPool` subclass, built through
 * `<PoolClass>.grant()` and extended with any combination of the nine
 * capability methods.
 */
export class WaldeUserPoolGrant<
  TPoolClass extends WaldeUserPoolClass,
  TCapability extends UserPoolCapability,
> extends WaldeGrant<typeof USER_POOL_GRANT_KIND_NAME, TPoolClass, TCapability> {
  public readonly poolName: string;

  constructor(resource: TPoolClass, capabilities: readonly TCapability[]) {
    super(USER_POOL_GRANT_KIND_NAME, resource, canonicalUserPoolCapabilities(capabilities));
    this.poolName = safePoolNameFromClass(resource);
    Object.freeze(this);
  }

  read(): WaldeUserPoolGrant<TPoolClass, TCapability | 'read'> {
    return new WaldeUserPoolGrant<TPoolClass, TCapability | 'read'>(
      this.resource,
      [...this.capabilities, 'read'],
    );
  }

  invite(): WaldeUserPoolGrant<TPoolClass, TCapability | 'invite'> {
    return new WaldeUserPoolGrant<TPoolClass, TCapability | 'invite'>(
      this.resource,
      [...this.capabilities, 'invite'],
    );
  }

  updateProfile(): WaldeUserPoolGrant<TPoolClass, TCapability | 'update-profile'> {
    return new WaldeUserPoolGrant<TPoolClass, TCapability | 'update-profile'>(
      this.resource,
      [...this.capabilities, 'update-profile'],
    );
  }

  manageGroups(): WaldeUserPoolGrant<TPoolClass, TCapability | 'manage-groups'> {
    return new WaldeUserPoolGrant<TPoolClass, TCapability | 'manage-groups'>(
      this.resource,
      [...this.capabilities, 'manage-groups'],
    );
  }

  suspend(): WaldeUserPoolGrant<TPoolClass, TCapability | 'suspend'> {
    return new WaldeUserPoolGrant<TPoolClass, TCapability | 'suspend'>(
      this.resource,
      [...this.capabilities, 'suspend'],
    );
  }

  revokeSessions(): WaldeUserPoolGrant<TPoolClass, TCapability | 'revoke-sessions'> {
    return new WaldeUserPoolGrant<TPoolClass, TCapability | 'revoke-sessions'>(
      this.resource,
      [...this.capabilities, 'revoke-sessions'],
    );
  }

  resetPassword(): WaldeUserPoolGrant<TPoolClass, TCapability | 'reset-password'> {
    return new WaldeUserPoolGrant<TPoolClass, TCapability | 'reset-password'>(
      this.resource,
      [...this.capabilities, 'reset-password'],
    );
  }

  delete(): WaldeUserPoolGrant<TPoolClass, TCapability | 'delete'> {
    return new WaldeUserPoolGrant<TPoolClass, TCapability | 'delete'>(
      this.resource,
      [...this.capabilities, 'delete'],
    );
  }

  /** Lets the handler link accounts on WhatsApp and Telegram to a user, list them, and end a link. */
  linkAccounts(): WaldeUserPoolGrant<TPoolClass, TCapability | 'link-accounts'> {
    return new WaldeUserPoolGrant<TPoolClass, TCapability | 'link-accounts'>(
      this.resource,
      [...this.capabilities, 'link-accounts'],
    );
  }
}
