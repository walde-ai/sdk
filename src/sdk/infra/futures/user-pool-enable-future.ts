import { Future, type Result, err } from '@/std';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { type WaldeError, toWaldeError } from '@/sdk/domain/errors';
import { EnablePoolUser } from '@/sdk/domain/interactors/user-pool/enable-pool-user';
import type { UserPoolAdminIdentity } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import type { UserPoolFutureDependencies } from './user-pool-future-deps';

export interface UserPoolEnableFutureParams {
  readonly definition: UserPoolDefinition;
  readonly identity: UserPoolAdminIdentity;
}

export class UserPoolEnableFuture extends Future<void, UserPoolEnableFuture> {
  constructor(
    private readonly dependencies: UserPoolFutureDependencies,
    private readonly params: UserPoolEnableFutureParams,
  ) {
    super({ parent: undefined as unknown as UserPoolEnableFuture });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    try {
      return await new EnablePoolUser({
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
