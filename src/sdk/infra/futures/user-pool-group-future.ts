import { Future, type Result, err } from '@/std';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { WaldeValidationError } from '@/sdk/domain/errors';
import type { UserPoolFutureDependencies } from './user-pool-future-deps';
import { UserPoolUsersFuture } from './user-pool-users-future';

export interface UserPoolGroupFutureParams {
  readonly definition: UserPoolDefinition;
  readonly groupName: string;
}

/**
 * Navigation future returned by `userPool(...).group(name)`.
 */
export class UserPoolGroupFuture<TPool extends WaldeUserPoolClass> extends Future<
  UserPoolGroupFuture<TPool>,
  UserPoolGroupFuture<TPool>
> {
  constructor(
    private readonly dependencies: UserPoolFutureDependencies,
    private readonly params: UserPoolGroupFutureParams,
  ) {
    super({ parent: undefined as unknown as UserPoolGroupFuture<TPool> });
  }

  users(): UserPoolUsersFuture<TPool> {
    return new UserPoolUsersFuture<TPool>(this.dependencies, {
      definition: this.params.definition,
      groupName: this.params.groupName,
      limit: undefined,
      cursor: undefined,
    });
  }

  async resolve(): Promise<Result<never, WaldeValidationError>> {
    return err(
      new WaldeValidationError(
        `Group "${this.params.groupName}" of user pool "${this.params.definition.name}" is reached through .users().resolve().`,
        { pool: this.params.definition.name, group: this.params.groupName },
      ),
    );
  }
}
