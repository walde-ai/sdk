import { Future, type Result, err } from '@/std';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { type WaldeError, toWaldeError } from '@/sdk/domain/errors';
import { DeletePoolUser } from '@/sdk/domain/interactors/user-pool/delete-pool-user';
import type { UserPoolAdminIdentity } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import type { UserPoolFutureDependencies } from './user-pool-future-deps';

export interface UserPoolDeleteFutureParams {
  readonly definition: UserPoolDefinition;
  readonly identity: UserPoolAdminIdentity;
}

export class UserPoolDeleteFuture extends Future<void, UserPoolDeleteFuture> {
  constructor(
    private readonly dependencies: UserPoolFutureDependencies,
    private readonly params: UserPoolDeleteFutureParams,
  ) {
    super({ parent: undefined as unknown as UserPoolDeleteFuture });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    try {
      return await new DeletePoolUser({
        engineFactory: this.dependencies.engineFactory(),
        grants: this.dependencies.grants,
      }).execute({
        definition: this.params.definition,
        identity: this.params.identity,
      });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
