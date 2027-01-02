import { Future, type Result, err } from '@/std';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { type WaldeError, toWaldeError } from '@/sdk/domain/errors';
import { UpdatePoolUserProfile } from '@/sdk/domain/interactors/user-pool/update-pool-user-profile';
import type { UserPoolAdminIdentity } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import type { UserPoolFutureDependencies } from './user-pool-future-deps';

export interface UserPoolUpdateFutureParams {
  readonly definition: UserPoolDefinition;
  readonly identity: UserPoolAdminIdentity;
  readonly name: string | undefined;
  readonly language: string | undefined;
  readonly attributes: Readonly<Record<string, string>>;
}

export class UserPoolUpdateFuture extends Future<void, UserPoolUpdateFuture> {
  constructor(
    private readonly dependencies: UserPoolFutureDependencies,
    private readonly params: UserPoolUpdateFutureParams,
  ) {
    super({ parent: undefined as unknown as UserPoolUpdateFuture });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    try {
      return await new UpdatePoolUserProfile({
        engineFactory: this.dependencies.engineFactory(),
        grants: this.dependencies.grants,
      }).execute({
        definition: this.params.definition,
        identity: this.params.identity,
        name: this.params.name,
        language: this.params.language,
        attributes: this.params.attributes,
      });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
