import { Future, type Result, err } from '@/std';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { type WaldeError, toWaldeError } from '@/sdk/domain/errors';
import { RemovePoolUserFromGroup } from '@/sdk/domain/interactors/user-pool/remove-pool-user-from-group';
import type { UserPoolAdminIdentity } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import type { UserPoolFutureDependencies } from './user-pool-future-deps';

export interface UserPoolGroupRemoveFutureParams {
  readonly definition: UserPoolDefinition;
  readonly identity: UserPoolAdminIdentity;
  readonly groupName: string;
}

export class UserPoolGroupRemoveFuture extends Future<void, UserPoolGroupRemoveFuture> {
  constructor(
    private readonly dependencies: UserPoolFutureDependencies,
    private readonly params: UserPoolGroupRemoveFutureParams,
  ) {
    super({ parent: undefined as unknown as UserPoolGroupRemoveFuture });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    try {
      return await new RemovePoolUserFromGroup({
        engineFactory: this.dependencies.engineFactory(),
        grants: this.dependencies.grants,
      }).execute({
        definition: this.params.definition,
        identity: this.params.identity,
        groupName: this.params.groupName,
      });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
