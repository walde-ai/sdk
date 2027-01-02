import { Future, type Result, err } from '@/std';
import {
  assertRequiredAttributesForCreate,
  encodeUserPoolProfile,
  type UserPoolProfile,
} from '@/sdk/domain/entities/pool-user';
import type { WaldeUserPoolClass, WaldeUserPoolGroupName } from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { WaldeValidationError } from '@/sdk/domain/errors';
import type { UserPoolAdminIdentity } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import { UserPoolCreateFuture } from './user-pool-create-future';
import type { UserPoolFutureDependencies } from './user-pool-future-deps';
import { UserPoolUpdateFuture } from './user-pool-update-future';

export interface UserPoolUserDraftFutureParams {
  readonly definition: UserPoolDefinition;
  readonly identity: UserPoolAdminIdentity;
  readonly name: string | undefined;
  readonly language: string | undefined;
  readonly attributes: Readonly<Record<string, string>>;
  readonly groups: readonly string[];
  readonly hasGroups: boolean;
}

export function assertDeclaredPoolGroup(definition: UserPoolDefinition, groupName: unknown): string {
  if (typeof groupName !== 'string' || groupName.length === 0) {
    throw new WaldeValidationError(
      `Invalid group name for user pool "${definition.name}": expected a non-empty string.`,
      { pool: definition.name, group: groupName },
    );
  }
  const declared = definition.groups.some((group): boolean => group.name === groupName);
  if (!declared) {
    const available =
      definition.groups.length > 0
        ? definition.groups.map((g): string => g.name).join(', ')
        : 'none';
    throw new WaldeValidationError(
      `Unknown group "${groupName}" on user pool "${definition.name}". Declared groups: ${available}.`,
      { pool: definition.name, group: groupName },
    );
  }
  return groupName;
}

/**
 * Draft future returned by `profile(...)` and `groups(...)`. Each call
 * validates eagerly and returns a new immutable draft; ends in `create()` or
 * `update()`.
 */
export class UserPoolUserDraftFuture<TPool extends WaldeUserPoolClass> extends Future<
  UserPoolUserDraftFuture<TPool>,
  UserPoolUserDraftFuture<TPool>
> {
  constructor(
    private readonly dependencies: UserPoolFutureDependencies,
    private readonly params: UserPoolUserDraftFutureParams,
  ) {
    super({ parent: undefined as unknown as UserPoolUserDraftFuture<TPool> });
  }

  profile(values: UserPoolProfile<TPool>): UserPoolUserDraftFuture<TPool> {
    const encoded = encodeUserPoolProfile(this.params.definition, values);
    return new UserPoolUserDraftFuture<TPool>(this.dependencies, {
      ...this.params,
      name: encoded.name !== undefined ? encoded.name : this.params.name,
      language: encoded.language ?? this.params.language,
      attributes: Object.freeze({
        ...this.params.attributes,
        ...encoded.attributes,
      }),
    });
  }

  groups(...names: WaldeUserPoolGroupName<TPool>[]): UserPoolUserDraftFuture<TPool> {
    if (this.params.identity.by !== 'email') {
      throw new WaldeValidationError(
        `User pool "${this.params.definition.name}": groups(...) is only available when inviting a user with user({ email }).`,
        { pool: this.params.definition.name },
      );
    }
    if (names.length === 0) {
      throw new WaldeValidationError(
        `User pool "${this.params.definition.name}": groups(...) requires at least one group name.`,
        { pool: this.params.definition.name },
      );
    }
    const validated = names.map((name): string =>
      assertDeclaredPoolGroup(this.params.definition, name),
    );
    return new UserPoolUserDraftFuture<TPool>(this.dependencies, {
      ...this.params,
      groups: Object.freeze([...this.params.groups, ...validated]),
      hasGroups: true,
    });
  }

  create(): UserPoolCreateFuture<TPool> {
    if (this.params.identity.by !== 'email') {
      throw new WaldeValidationError(
        `User pool "${this.params.definition.name}": create() requires an email selector (user({ email })), because Cognito assigns the user id.`,
        { pool: this.params.definition.name },
      );
    }
    assertRequiredAttributesForCreate(this.params.definition, this.params.attributes);
    return new UserPoolCreateFuture<TPool>(this.dependencies, {
      definition: this.params.definition,
      email: this.params.identity.value,
      name: this.params.name,
      language: this.params.language,
      attributes: this.params.attributes,
      groups: this.params.groups,
    });
  }

  update(): UserPoolUpdateFuture {
    if (this.params.hasGroups) {
      throw new WaldeValidationError(
        `User pool "${this.params.definition.name}": update() cannot be chained after groups(...); use user(...).group(name).add() or .remove() to change group membership.`,
        { pool: this.params.definition.name },
      );
    }
    if (this.params.name === undefined && this.params.language === undefined && Object.keys(this.params.attributes).length === 0) {
      throw new WaldeValidationError(
        `User pool "${this.params.definition.name}": update() requires profile() to specify "name", "language" or at least one custom attribute.`,
        { pool: this.params.definition.name },
      );
    }
    return new UserPoolUpdateFuture(this.dependencies, {
      definition: this.params.definition,
      identity: this.params.identity,
      name: this.params.name,
      language: this.params.language,
      attributes: this.params.attributes,
    });
  }

  async resolve(): Promise<Result<never, WaldeValidationError>> {
    return err(
      new WaldeValidationError(
        `User draft on pool "${this.params.definition.name}" is reached through .create().resolve() or .update().resolve().`,
        { pool: this.params.definition.name },
      ),
    );
  }
}
