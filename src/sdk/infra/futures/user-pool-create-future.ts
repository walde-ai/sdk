import { Future, type Result, err } from '@/std';
import type { PoolUser } from '@/sdk/domain/entities/pool-user';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { type WaldeError, toWaldeError } from '@/sdk/domain/errors';
import { InvitePoolUser } from '@/sdk/domain/interactors/user-pool/invite-pool-user';
import type { UserPoolFutureDependencies } from './user-pool-future-deps';

export interface UserPoolCreateFutureParams {
  readonly definition: UserPoolDefinition;
  readonly email: string;
  readonly name: string | undefined;
  readonly language: string | undefined;
  readonly attributes: Readonly<Record<string, string>>;
  readonly groups: readonly string[];
}

export class UserPoolCreateFuture<TPool extends WaldeUserPoolClass> extends Future<
  PoolUser<TPool>,
  UserPoolCreateFuture<TPool>
> {
  constructor(
    private readonly dependencies: UserPoolFutureDependencies,
    private readonly params: UserPoolCreateFutureParams,
  ) {
    super({ parent: undefined as unknown as UserPoolCreateFuture<TPool> });
  }

  async resolve(): Promise<Result<PoolUser<TPool>, WaldeError>> {
    try {
      return await new InvitePoolUser({
        engineFactory: this.dependencies.engineFactory(),
        grants: this.dependencies.grants,
      }).execute<TPool>({
        definition: this.params.definition,
        email: this.params.email,
        name: this.params.name,
        language: this.params.language,
        attributes: this.params.attributes,
        groups: this.params.groups,
      });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
