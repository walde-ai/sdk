import { Future, type Result, err } from '@/std';
import {
  parseUserPoolIdentity,
  type UserPoolIdentity,
} from '@/sdk/domain/entities/pool-user';
import type { WaldeUserPoolClass, WaldeUserPoolGroupName } from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { WaldeValidationError } from '@/sdk/domain/errors';
import type { IUserPoolAdminEngine } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import type { UserPoolFutureDependencies } from './user-pool-future-deps';
import { UserPoolGroupFuture } from './user-pool-group-future';
import { assertDeclaredPoolGroup } from './user-pool-user-draft-future';
import { UserPoolUserFuture } from './user-pool-user-future';
import { UserPoolUsersFuture } from './user-pool-users-future';

export interface UserPoolFutureParams extends UserPoolFutureDependencies {
  readonly definition: UserPoolDefinition;
}

/**
 * Navigation future returned by `this.cloud().userPool(PoolClass)`.
 */
export class UserPoolFuture<TPool extends WaldeUserPoolClass> extends Future<
  UserPoolFuture<TPool>,
  IUserPoolAdminEngine
> {
  private readonly dependencies: UserPoolFutureDependencies;
  private readonly definition: UserPoolDefinition;

  constructor(params: UserPoolFutureParams) {
    super({ parent: undefined as unknown as IUserPoolAdminEngine });
    this.dependencies = {
      engineFactory: params.engineFactory,
      grants: params.grants,
      openAccounts: params.openAccounts,
    };
    this.definition = params.definition;
  }

  get userPoolDefinition(): UserPoolDefinition {
    return this.definition;
  }

  user(identity: UserPoolIdentity): UserPoolUserFuture<TPool> {
    const normalized = parseUserPoolIdentity(identity, this.definition.name);
    return new UserPoolUserFuture<TPool>(this.dependencies, {
      definition: this.definition,
      identity: normalized,
    });
  }

  users(): UserPoolUsersFuture<TPool> {
    return new UserPoolUsersFuture<TPool>(this.dependencies, {
      definition: this.definition,
      groupName: undefined,
      limit: undefined,
      cursor: undefined,
    });
  }

  group(name: WaldeUserPoolGroupName<TPool>): UserPoolGroupFuture<TPool> {
    const groupName = assertDeclaredPoolGroup(this.definition, name);
    return new UserPoolGroupFuture<TPool>(this.dependencies, {
      definition: this.definition,
      groupName,
    });
  }

  async resolve(): Promise<Result<never, WaldeValidationError>> {
    return err(
      new WaldeValidationError(
        `User pool "${this.definition.name}" is reached through .user(identity), .users(), or .group(name).`,
        { pool: this.definition.name },
      ),
    );
  }
}
