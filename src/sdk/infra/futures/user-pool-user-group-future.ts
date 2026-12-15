import { Future, type Result, err } from '@/std';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { WaldeValidationError } from '@/sdk/domain/errors';
import type { UserPoolAdminIdentity } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import type { UserPoolFutureDependencies } from './user-pool-future-deps';
import { UserPoolGroupAddFuture } from './user-pool-group-add-future';
import { UserPoolGroupRemoveFuture } from './user-pool-group-remove-future';

export interface UserPoolUserGroupFutureParams {
  readonly definition: UserPoolDefinition;
  readonly identity: UserPoolAdminIdentity;
  readonly groupName: string;
}

/**
 * Navigation future returned by `userPool(...).user(...).group(name)`.
 */
export class UserPoolUserGroupFuture extends Future<
  UserPoolUserGroupFuture,
  UserPoolUserGroupFuture
> {
  constructor(
    private readonly dependencies: UserPoolFutureDependencies,
    private readonly params: UserPoolUserGroupFutureParams,
  ) {
    super({ parent: undefined as unknown as UserPoolUserGroupFuture });
  }

  add(): UserPoolGroupAddFuture {
    return new UserPoolGroupAddFuture(this.dependencies, {
      definition: this.params.definition,
      identity: this.params.identity,
      groupName: this.params.groupName,
    });
  }

  remove(): UserPoolGroupRemoveFuture {
    return new UserPoolGroupRemoveFuture(this.dependencies, {
      definition: this.params.definition,
      identity: this.params.identity,
      groupName: this.params.groupName,
    });
  }

  async resolve(): Promise<Result<never, WaldeValidationError>> {
    return err(
      new WaldeValidationError(
        `Group "${this.params.groupName}" of user pool "${this.params.definition.name}" is reached through .add().resolve() or .remove().resolve().`,
        { pool: this.params.definition.name, group: this.params.groupName },
      ),
    );
  }
}
