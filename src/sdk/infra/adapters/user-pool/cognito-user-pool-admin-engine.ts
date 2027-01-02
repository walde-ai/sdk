import { type Option, type Result, err, none, ok, some } from '@/std';
import { mapCognitoUserStatus } from '@/sdk/domain/entities/pool-user';
import { USER_POOL_COGNITO_ATTRIBUTE_PREFIX } from '@/sdk/domain/entities/user-pool-definition';
import { USER_LANGUAGE_ATTRIBUTE, userLanguageOf } from '@/sdk/domain/entities/user-language';
import {
  WaldeUserPoolEngineError,
  WaldeUserPoolUserError,
  type WaldeError,
} from '@/sdk/domain/errors';
import type {
  CreatePoolUserEngineInput,
  IUserPoolAdminEngine,
  ListPoolGroupUsersEngineInput,
  ListPoolUsersEngineInput,
  PoolUserGroupMembershipEngineInput,
  RawPoolUser,
  RawPoolUserPage,
  RawPoolUserSummary,
  UpdatePoolUserAttributesEngineInput,
  UserPoolAdminIdentity,
} from '@/sdk/domain/ports/out/user-pool-admin-engine';

export interface CognitoSendableClient {
  send(command: unknown): Promise<unknown>;
}

export interface CognitoIdpModule {
  readonly CognitoIdentityProviderClient: new (config: { region: string }) => CognitoSendableClient;
  readonly AdminGetUserCommand: new (input: Record<string, unknown>) => unknown;
  readonly AdminListGroupsForUserCommand: new (input: Record<string, unknown>) => unknown;
  readonly ListUsersCommand: new (input: Record<string, unknown>) => unknown;
  readonly ListUsersInGroupCommand: new (input: Record<string, unknown>) => unknown;
  readonly AdminCreateUserCommand: new (input: Record<string, unknown>) => unknown;
  readonly AdminUpdateUserAttributesCommand: new (input: Record<string, unknown>) => unknown;
  readonly AdminAddUserToGroupCommand: new (input: Record<string, unknown>) => unknown;
  readonly AdminRemoveUserFromGroupCommand: new (input: Record<string, unknown>) => unknown;
  readonly AdminDisableUserCommand: new (input: Record<string, unknown>) => unknown;
  readonly AdminEnableUserCommand: new (input: Record<string, unknown>) => unknown;
  readonly AdminUserGlobalSignOutCommand: new (input: Record<string, unknown>) => unknown;
  readonly AdminResetUserPasswordCommand: new (input: Record<string, unknown>) => unknown;
  readonly AdminDeleteUserCommand: new (input: Record<string, unknown>) => unknown;
}

export interface CognitoUserPoolAdminEngineParams {
  readonly poolName: string;
  readonly userPoolId: string;
  readonly region: string;
  readonly moduleLoader?: () => Promise<CognitoIdpModule>;
  readonly client?: CognitoSendableClient;
}

interface CognitoAttributeEntry {
  readonly Name?: string;
  readonly Value?: string;
}

interface CognitoUserWire {
  readonly Username?: string;
  readonly Attributes?: readonly CognitoAttributeEntry[];
  readonly UserAttributes?: readonly CognitoAttributeEntry[];
  readonly Enabled?: boolean;
  readonly UserStatus?: string;
  readonly UserCreateDate?: Date | string;
  readonly UserLastModifiedDate?: Date | string;
}

let cachedDefaultModulePromise: Promise<CognitoIdpModule> | null = null;

function defaultLoadCognitoModule(): Promise<CognitoIdpModule> {
  if (cachedDefaultModulePromise === null) {
    cachedDefaultModulePromise = import(
      '@aws-sdk/client-cognito-identity-provider'
    ) as unknown as Promise<CognitoIdpModule>;
  }
  return cachedDefaultModulePromise;
}

function escapeCognitoFilterValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function toIsoTimestamp(value: Date | string | undefined): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string') {
    return value;
  }
  return new Date(0).toISOString();
}

function mapCognitoUserToSummary(wire: CognitoUserWire): RawPoolUserSummary {
  const attrs = wire.Attributes ?? wire.UserAttributes ?? [];
  let sub = '';
  let email = '';
  let emailVerified = false;
  let name: string | undefined;
  let language: string | undefined;
  let identities: string | undefined;
  const customAttributes: Record<string, string> = {};

  for (const attr of attrs) {
    if (typeof attr.Name !== 'string' || typeof attr.Value !== 'string') {
      continue;
    }
    if (attr.Name === 'sub') {
      sub = attr.Value;
    } else if (attr.Name === 'email') {
      email = attr.Value;
    } else if (attr.Name === 'email_verified') {
      emailVerified = attr.Value === 'true';
    } else if (attr.Name === 'name') {
      name = attr.Value;
    } else if (attr.Name === USER_LANGUAGE_ATTRIBUTE) {
      language = userLanguageOf(attr.Value);
    } else if (attr.Name === 'identities') {
      identities = attr.Value;
    } else if (attr.Name.startsWith(USER_POOL_COGNITO_ATTRIBUTE_PREFIX)) {
      customAttributes[attr.Name.slice(USER_POOL_COGNITO_ATTRIBUTE_PREFIX.length)] = attr.Value;
    }
  }

  const username = wire.Username ?? email;
  return {
    id: sub,
    username,
    email: email.length > 0 ? email : username,
    emailVerified,
    name,
    language,
    status: mapCognitoUserStatus(wire.UserStatus),
    enabled: wire.Enabled !== false,
    attributes: customAttributes,
    createdAt: toIsoTimestamp(wire.UserCreateDate),
    updatedAt: toIsoTimestamp(wire.UserLastModifiedDate),
    ...(identities === undefined ? {} : { identities }),
  };
}

function extractAwsErrorInfo(error: unknown): { readonly name: string; readonly message: string } {
  if (error instanceof Error) {
    const awsName = (error as { name?: string }).name ?? error.constructor.name ?? 'UnknownError';
    return { name: awsName, message: error.message };
  }
  return { name: 'UnknownError', message: String(error) };
}

function isUserNotFoundError(error: unknown): boolean {
  return extractAwsErrorInfo(error).name === 'UserNotFoundException';
}

function describeIdentity(identity: UserPoolAdminIdentity): string {
  return `${identity.by} "${identity.value}"`;
}

/**
 * AWS Cognito implementation of `IUserPoolAdminEngine`.
 *
 * Imports `@aws-sdk/client-cognito-identity-provider` lazily on first call so
 * Lambdas that never touch a user pool never pay its load cost. Maps Walde
 * attribute names to Cognito `custom:` attributes exclusively inside this
 * adapter. Resolves `{ by: 'email' }` directly as `Username` and resolves
 * `{ by: 'id' }` (`sub`) via `ListUsers(Filter: 'sub = "..."', Limit: 1)` per
 * the live Cognito contract.
 */
export class CognitoUserPoolAdminEngine implements IUserPoolAdminEngine {
  private readonly loadModule: () => Promise<CognitoIdpModule>;
  private client: CognitoSendableClient | null;

  constructor(private readonly params: CognitoUserPoolAdminEngineParams) {
    this.loadModule = params.moduleLoader ?? defaultLoadCognitoModule;
    this.client = params.client ?? null;
  }

  async getUser(identity: UserPoolAdminIdentity): Promise<Result<Option<RawPoolUser>, WaldeError>> {
    try {
      const { mod, client } = await this.ready();
      const username = await this.resolveUsernameOrNull(mod, client, identity);
      if (username === null) {
        return ok(none());
      }

      let userResponse: CognitoUserWire;
      try {
        userResponse = (await client.send(
          new mod.AdminGetUserCommand({
            UserPoolId: this.params.userPoolId,
            Username: username,
          }),
        )) as CognitoUserWire;
      } catch (error) {
        if (isUserNotFoundError(error)) {
          return ok(none());
        }
        throw error;
      }

      const groups: string[] = [];
      let nextToken: string | undefined;
      do {
        const groupResponse = (await client.send(
          new mod.AdminListGroupsForUserCommand({
            UserPoolId: this.params.userPoolId,
            Username: userResponse.Username ?? username,
            Limit: 60,
            ...(nextToken !== undefined ? { NextToken: nextToken } : {}),
          }),
        )) as { Groups?: Array<{ GroupName?: string }>; NextToken?: string };
        for (const group of groupResponse.Groups ?? []) {
          if (typeof group.GroupName === 'string') {
            groups.push(group.GroupName);
          }
        }
        nextToken = groupResponse.NextToken;
      } while (nextToken !== undefined);

      const summary = mapCognitoUserToSummary(userResponse);
      return ok(some({ ...summary, groups }));
    } catch (error) {
      return err(this.mapError('get', error, { identity }));
    }
  }

  async listUsers(input: ListPoolUsersEngineInput): Promise<Result<RawPoolUserPage, WaldeError>> {
    try {
      const { mod, client } = await this.ready();
      const response = (await client.send(
        new mod.ListUsersCommand({
          UserPoolId: this.params.userPoolId,
          Limit: input.limit ?? 60,
          ...(input.cursor !== undefined && input.cursor.length > 0
            ? { PaginationToken: input.cursor }
            : {}),
        }),
      )) as { Users?: CognitoUserWire[]; PaginationToken?: string };

      const items = (response.Users ?? []).map(mapCognitoUserToSummary);
      return ok({ items, nextCursor: response.PaginationToken ?? '' });
    } catch (error) {
      return err(this.mapError('list', error, {}));
    }
  }

  async listUsersInGroup(
    input: ListPoolGroupUsersEngineInput,
  ): Promise<Result<RawPoolUserPage, WaldeError>> {
    try {
      const { mod, client } = await this.ready();
      const response = (await client.send(
        new mod.ListUsersInGroupCommand({
          UserPoolId: this.params.userPoolId,
          GroupName: input.groupName,
          Limit: input.limit ?? 60,
          ...(input.cursor !== undefined && input.cursor.length > 0
            ? { NextToken: input.cursor }
            : {}),
        }),
      )) as { Users?: CognitoUserWire[]; NextToken?: string };

      const items = (response.Users ?? []).map(mapCognitoUserToSummary);
      return ok({ items, nextCursor: response.NextToken ?? '' });
    } catch (error) {
      return err(this.mapError('group.users', error, { groupName: input.groupName }));
    }
  }

  async createUser(
    input: CreatePoolUserEngineInput,
  ): Promise<Result<RawPoolUserSummary, WaldeError>> {
    try {
      const { mod, client } = await this.ready();
      const userAttributes: Array<{ Name: string; Value: string }> = [
        { Name: 'email', Value: input.email },
        { Name: 'email_verified', Value: 'true' },
      ];
      if (input.name !== undefined) {
        userAttributes.push({ Name: 'name', Value: input.name });
      }
      if (input.language !== undefined) {
        userAttributes.push({ Name: USER_LANGUAGE_ATTRIBUTE, Value: input.language });
      }
      for (const [attrName, attrValue] of Object.entries(input.attributes)) {
        userAttributes.push({
          Name: `${USER_POOL_COGNITO_ATTRIBUTE_PREFIX}${attrName}`,
          Value: attrValue,
        });
      }

      const response = (await client.send(
        new mod.AdminCreateUserCommand({
          UserPoolId: this.params.userPoolId,
          Username: input.email,
          UserAttributes: userAttributes,
        }),
      )) as { User?: CognitoUserWire };

      if (response.User === undefined) {
        return err(
          new WaldeUserPoolEngineError(
            'EmptyCreateUserResponse',
            `User pool "${this.params.poolName}": AdminCreateUser returned no user record.`,
            undefined,
            { pool: this.params.poolName, operation: 'create' },
          ),
        );
      }
      return ok(mapCognitoUserToSummary(response.User));
    } catch (error) {
      return err(
        this.mapError('create', error, {
          identity: { by: 'email', value: input.email },
        }),
      );
    }
  }

  async updateUserAttributes(
    input: UpdatePoolUserAttributesEngineInput,
  ): Promise<Result<void, WaldeError>> {
    try {
      const { mod, client } = await this.ready();
      const username = await this.resolveUsernameOrThrow(mod, client, input.identity);
      const userAttributes: Array<{ Name: string; Value: string }> = [];
      if (input.name !== undefined) {
        userAttributes.push({ Name: 'name', Value: input.name });
      }
      if (input.language !== undefined) {
        userAttributes.push({ Name: USER_LANGUAGE_ATTRIBUTE, Value: input.language });
      }
      for (const [attrName, attrValue] of Object.entries(input.attributes)) {
        userAttributes.push({
          Name: `${USER_POOL_COGNITO_ATTRIBUTE_PREFIX}${attrName}`,
          Value: attrValue,
        });
      }
      await client.send(
        new mod.AdminUpdateUserAttributesCommand({
          UserPoolId: this.params.userPoolId,
          Username: username,
          UserAttributes: userAttributes,
        }),
      );
      return ok(undefined);
    } catch (error) {
      return err(this.mapError('update', error, { identity: input.identity }));
    }
  }

  async addUserToGroup(
    input: PoolUserGroupMembershipEngineInput,
  ): Promise<Result<void, WaldeError>> {
    try {
      const { mod, client } = await this.ready();
      const username = await this.resolveUsernameOrThrow(mod, client, input.identity);
      await client.send(
        new mod.AdminAddUserToGroupCommand({
          UserPoolId: this.params.userPoolId,
          Username: username,
          GroupName: input.groupName,
        }),
      );
      return ok(undefined);
    } catch (error) {
      return err(
        this.mapError('group.add', error, {
          identity: input.identity,
          groupName: input.groupName,
        }),
      );
    }
  }

  async removeUserFromGroup(
    input: PoolUserGroupMembershipEngineInput,
  ): Promise<Result<void, WaldeError>> {
    try {
      const { mod, client } = await this.ready();
      const username = await this.resolveUsernameOrThrow(mod, client, input.identity);
      await client.send(
        new mod.AdminRemoveUserFromGroupCommand({
          UserPoolId: this.params.userPoolId,
          Username: username,
          GroupName: input.groupName,
        }),
      );
      return ok(undefined);
    } catch (error) {
      return err(
        this.mapError('group.remove', error, {
          identity: input.identity,
          groupName: input.groupName,
        }),
      );
    }
  }

  async disableUser(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>> {
    try {
      const { mod, client } = await this.ready();
      const username = await this.resolveUsernameOrThrow(mod, client, identity);
      await client.send(
        new mod.AdminDisableUserCommand({
          UserPoolId: this.params.userPoolId,
          Username: username,
        }),
      );
      return ok(undefined);
    } catch (error) {
      return err(this.mapError('disable', error, { identity }));
    }
  }

  async enableUser(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>> {
    try {
      const { mod, client } = await this.ready();
      const username = await this.resolveUsernameOrThrow(mod, client, identity);
      await client.send(
        new mod.AdminEnableUserCommand({
          UserPoolId: this.params.userPoolId,
          Username: username,
        }),
      );
      return ok(undefined);
    } catch (error) {
      return err(this.mapError('enable', error, { identity }));
    }
  }

  async globalSignOut(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>> {
    try {
      const { mod, client } = await this.ready();
      const username = await this.resolveUsernameOrThrow(mod, client, identity);
      await client.send(
        new mod.AdminUserGlobalSignOutCommand({
          UserPoolId: this.params.userPoolId,
          Username: username,
        }),
      );
      return ok(undefined);
    } catch (error) {
      return err(this.mapError('signOut', error, { identity }));
    }
  }

  async resetPassword(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>> {
    try {
      const { mod, client } = await this.ready();
      const username = await this.resolveUsernameOrThrow(mod, client, identity);
      await client.send(
        new mod.AdminResetUserPasswordCommand({
          UserPoolId: this.params.userPoolId,
          Username: username,
        }),
      );
      return ok(undefined);
    } catch (error) {
      return err(this.mapError('resetPassword', error, { identity }));
    }
  }

  async deleteUser(identity: UserPoolAdminIdentity): Promise<Result<void, WaldeError>> {
    try {
      const { mod, client } = await this.ready();
      const username = await this.resolveUsernameOrThrow(mod, client, identity);
      await client.send(
        new mod.AdminDeleteUserCommand({
          UserPoolId: this.params.userPoolId,
          Username: username,
        }),
      );
      return ok(undefined);
    } catch (error) {
      return err(this.mapError('delete', error, { identity }));
    }
  }

  private async ready(): Promise<{ readonly mod: CognitoIdpModule; readonly client: CognitoSendableClient }> {
    const mod = await this.loadModule();
    if (this.client === null) {
      this.client = new mod.CognitoIdentityProviderClient({ region: this.params.region });
    }
    return { mod, client: this.client };
  }

  private async resolveUsernameOrNull(
    mod: CognitoIdpModule,
    client: CognitoSendableClient,
    identity: UserPoolAdminIdentity,
  ): Promise<string | null> {
    if (identity.by === 'email') {
      return identity.value;
    }
    const listed = (await client.send(
      new mod.ListUsersCommand({
        UserPoolId: this.params.userPoolId,
        Filter: `sub = "${escapeCognitoFilterValue(identity.value)}"`,
        Limit: 1,
      }),
    )) as { Users?: CognitoUserWire[] };
    const matched = (listed.Users ?? [])[0];
    if (matched === undefined || typeof matched.Username !== 'string') {
      return null;
    }
    return matched.Username;
  }

  private async resolveUsernameOrThrow(
    mod: CognitoIdpModule,
    client: CognitoSendableClient,
    identity: UserPoolAdminIdentity,
  ): Promise<string> {
    const resolved = await this.resolveUsernameOrNull(mod, client, identity);
    if (resolved === null) {
      throw new WaldeUserPoolUserError(
        'user-not-found',
        `User ${describeIdentity(identity)} was not found in user pool "${this.params.poolName}".`,
        { pool: this.params.poolName, identity },
      );
    }
    return resolved;
  }

  private mapError(
    operation: string,
    error: unknown,
    context: {
      readonly identity?: UserPoolAdminIdentity;
      readonly groupName?: string;
    },
  ): WaldeError {
    if (error instanceof WaldeUserPoolUserError || error instanceof WaldeUserPoolEngineError) {
      return error;
    }
    const { name, message } = extractAwsErrorInfo(error);
    const cause = error instanceof Error ? error : undefined;
    const identityLabel =
      context.identity !== undefined ? describeIdentity(context.identity) : 'unknown user';

    if (name === 'UserNotFoundException') {
      return new WaldeUserPoolUserError(
        'user-not-found',
        `User ${identityLabel} was not found in user pool "${this.params.poolName}".`,
        { pool: this.params.poolName, operation, identity: context.identity },
      );
    }
    if (name === 'UsernameExistsException') {
      return new WaldeUserPoolUserError(
        'user-exists',
        `User ${identityLabel} already exists in user pool "${this.params.poolName}".`,
        { pool: this.params.poolName, operation, identity: context.identity },
      );
    }
    if (
      name === 'ResourceNotFoundException' &&
      context.groupName !== undefined &&
      !/user pool/i.test(message)
    ) {
      return new WaldeUserPoolUserError(
        'group-not-found',
        `Group "${context.groupName}" does not exist in user pool "${this.params.poolName}" (for ${identityLabel}). Push the site so the group is created in Cognito.`,
        {
          pool: this.params.poolName,
          operation,
          groupName: context.groupName,
          identity: context.identity,
        },
      );
    }
    return new WaldeUserPoolEngineError(
      name,
      `User pool "${this.params.poolName}": ${name} — ${message}`,
      cause,
      { pool: this.params.poolName, operation },
    );
  }
}
