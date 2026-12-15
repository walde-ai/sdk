import { Future, type Result, err } from '@/std';
import type { UserPoolPage } from '@/sdk/domain/entities/pool-user';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { type WaldeError, toWaldeError } from '@/sdk/domain/errors';
import { ListPoolGroupUsers } from '@/sdk/domain/interactors/user-pool/list-pool-group-users';
import { ListPoolUsers } from '@/sdk/domain/interactors/user-pool/list-pool-users';
import type { UserPoolFutureDependencies } from './user-pool-future-deps';

export interface UserPoolListFutureParams {
  readonly definition: UserPoolDefinition;
  readonly groupName: string | undefined;
  readonly limit: number | undefined;
  readonly cursor: string | undefined;
}

export class UserPoolListFuture<TPool extends WaldeUserPoolClass> extends Future<
  UserPoolPage<TPool>,
  UserPoolListFuture<TPool>
> {
  constructor(
    private readonly dependencies: UserPoolFutureDependencies,
    private readonly params: UserPoolListFutureParams,
  ) {
    super({ parent: undefined as unknown as UserPoolListFuture<TPool> });
  }

  async resolve(): Promise<Result<UserPoolPage<TPool>, WaldeError>> {
    try {
      const deps = {
        engineFactory: this.dependencies.engineFactory(),
        grants: this.dependencies.grants,
      };
      if (this.params.groupName !== undefined) {
        return await new ListPoolGroupUsers(deps).execute<TPool>({
          definition: this.params.definition,
          groupName: this.params.groupName,
          limit: this.params.limit,
          cursor: this.params.cursor,
        });
      }
      return await new ListPoolUsers(deps).execute<TPool>({
        definition: this.params.definition,
        limit: this.params.limit,
        cursor: this.params.cursor,
      });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
