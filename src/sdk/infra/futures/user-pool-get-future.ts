import { Future, type Option, type Result, err } from '@/std';
import type { PoolUser } from '@/sdk/domain/entities/pool-user';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { type WaldeError, toWaldeError } from '@/sdk/domain/errors';
import { GetPoolUser } from '@/sdk/domain/interactors/user-pool/get-pool-user';
import type { UserPoolAdminIdentity } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import type { UserPoolFutureDependencies } from './user-pool-future-deps';

export interface UserPoolGetFutureParams {
  readonly definition: UserPoolDefinition;
  readonly identity: UserPoolAdminIdentity;
}

export class UserPoolGetFuture<TPool extends WaldeUserPoolClass> extends Future<
  Option<PoolUser<TPool>>,
  UserPoolGetFuture<TPool>
> {
  constructor(
    private readonly dependencies: UserPoolFutureDependencies,
    private readonly params: UserPoolGetFutureParams,
  ) {
    super({ parent: undefined as unknown as UserPoolGetFuture<TPool> });
  }

  async resolve(): Promise<Result<Option<PoolUser<TPool>>, WaldeError>> {
    try {
      return await new GetPoolUser({
        engineFactory: this.dependencies.engineFactory(),
        grants: this.dependencies.grants,
      }).execute<TPool>({
        definition: this.params.definition,
        identity: this.params.identity,
      });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
