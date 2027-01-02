import type { Option, Result } from '@/std';
import type { PoolUserStatus } from '@/sdk/domain/entities/pool-user';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import type { WaldeError } from '@/sdk/domain/errors';

/**
 * Plain-data user identity passed across the `IUserPoolAdminEngine` boundary.
 * Emails are already lowercased by the domain interactors.
 */
export type UserPoolAdminIdentity =
  | { readonly by: 'email'; readonly value: string }
  | { readonly by: 'id'; readonly value: string };

/**
 * Engine-level user summary carrying raw string custom attribute values keyed
 * by Walde attribute name (without Cognito's `custom:` prefix).
 */
export interface RawPoolUserSummary {
  readonly id: string;
  readonly username: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly name: string | undefined;
  /** Two small letters. */
  readonly language: string | undefined;
  readonly status: PoolUserStatus;
  readonly enabled: boolean;
  readonly attributes: Readonly<Record<string, string>>;
  readonly createdAt: string;
  readonly updatedAt: string;
  /**
   * The user's `identities` attribute as the engine reads it (Cognito's JSON
   * string, or the local store's array); absent when the user has none.
   */
  readonly identities?: unknown;
}

/**
 * Engine-level full user record including group memberships.
 */
export interface RawPoolUser extends RawPoolUserSummary {
  readonly groups: readonly string[];
}

/**
 * Engine-level listing page.
 */
export interface RawPoolUserPage {
  readonly items: readonly RawPoolUserSummary[];
  readonly nextCursor: string;
}

export interface CreatePoolUserEngineInput {
  readonly email: string;
  readonly name: string | undefined;
  /** Two small letters. */
  readonly language: string | undefined;
  readonly attributes: Readonly<Record<string, string>>;
}

export interface UpdatePoolUserAttributesEngineInput {
  readonly identity: UserPoolAdminIdentity;
  readonly name: string | undefined;
  /** Two small letters. */
  readonly language: string | undefined;
  readonly attributes: Readonly<Record<string, string>>;
}

export interface ListPoolUsersEngineInput {
  readonly limit: number | undefined;
  readonly cursor: string | undefined;
}

export interface ListPoolGroupUsersEngineInput {
  readonly groupName: string;
  readonly limit: number | undefined;
  readonly cursor: string | undefined;
}

export interface PoolUserGroupMembershipEngineInput {
  readonly identity: UserPoolAdminIdentity;
  readonly groupName: string;
}

/**
 * Output port for backend user-pool administration. Implemented by
 * `CognitoUserPoolAdminEngine` (AWS Lambda) and `LocalFileUserPoolAdminEngine`
 * (`walde dev` and `walde user --local`).
 */
export interface IUserPoolAdminEngine {
  getUser(identity: UserPoolAdminIdentity): Promise<Result<Option<RawPoolUser>, WaldeError>>;
  listUsers(input: ListPoolUsersEngineInput): Promise<Result<RawPoolUserPage, WaldeError>>;
  listUsersInGroup(input: ListPoolGroupUsersEngineInput): Promise<Result<RawPoolUserPage, WaldeError>>;
  createUser(input: CreatePoolUserEngineInput): Promise<Result<RawPoolUserSummary, WaldeError>>;
  updateUserAttributes(input: UpdatePoolUserAttributesEngineInput): Promise<Result<void, WaldeError>>;
  addUserToGroup(input: PoolUserGroupMembershipEngineInput): Promise<Result<void, WaldeError>>;
  removeUserFromGroup(input: PoolUserGroupMembershipEngineInput): Promise<Result<void, WaldeError>>;
  disableUser(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>>;
  enableUser(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>>;
  globalSignOut(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>>;
  resetPassword(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>>;
  deleteUser(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>>;
}

/**
 * Factory port resolving the `IUserPoolAdminEngine` for a validated
 * `UserPoolDefinition`.
 */
export interface IUserPoolAdminEngineFactory {
  engineOf(definition: UserPoolDefinition): Promise<Result<IUserPoolAdminEngine, WaldeError>>;
}
