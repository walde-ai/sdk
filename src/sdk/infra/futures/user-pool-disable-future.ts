import { Future, type Result, err } from '@/std';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { type WaldeError, toWaldeError } from '@/sdk/domain/errors';
import { DisablePoolUser } from '@/sdk/domain/interactors/user-pool/disable-pool-user';
import type { UserPoolAdminIdentity } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import type { UserPoolFutureDependencies } from './user-pool-future-deps';

export interface UserPoolDisableFutureParams {
  readonly definition: UserPoolDefinition;
  readonly identity: UserPoolAdminIdentity;
}

export class UserPoolDisableFuture extends Future<void, UserPoolDisableFuture> {
  constructor(
    private readonly dependencies: UserPoolFutureDependencies,
    private readonly params: UserPoolDisableFutureParams,
  ) {
    super({ parent: undefined as unknown as UserPoolDisableFuture });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    try {
      return await new DisablePoolUser({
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
