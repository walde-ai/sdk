import { Future, type Result, err } from '@/std';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { type WaldeError, toWaldeError } from '@/sdk/domain/errors';
import { ResetPoolUserPassword } from '@/sdk/domain/interactors/user-pool/reset-pool-user-password';
import type { UserPoolAdminIdentity } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import type { UserPoolFutureDependencies } from './user-pool-future-deps';

export interface UserPoolResetPasswordFutureParams {
  readonly definition: UserPoolDefinition;
  readonly identity: UserPoolAdminIdentity;
}

export class UserPoolResetPasswordFuture extends Future<void, UserPoolResetPasswordFuture> {
  constructor(
    private readonly dependencies: UserPoolFutureDependencies,
    private readonly params: UserPoolResetPasswordFutureParams,
  ) {
    super({ parent: undefined as unknown as UserPoolResetPasswordFuture });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    try {
      return await new ResetPoolUserPassword({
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
