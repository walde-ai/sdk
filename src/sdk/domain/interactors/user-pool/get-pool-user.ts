import { type Option, type Result, err, none, ok, some } from '@/std';
import type { PoolUser } from '@/sdk/domain/entities/pool-user';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { type WaldeError, toWaldeError } from '@/sdk/domain/errors';
import type { UserPoolAdminIdentity } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import { mapRawPoolUser, normalizeEngineIdentity } from './map-raw-pool-user';
import {
  resolveUserPoolAdminEngine,
  type UserPoolOperationDependencies,
} from './resolve-user-pool-admin-engine';

export interface GetPoolUserInput {
  readonly definition: UserPoolDefinition;
  readonly identity: UserPoolAdminIdentity;
}

export class GetPoolUser {
  constructor(private readonly dependencies: UserPoolOperationDependencies) {}

  async execute<TPool extends WaldeUserPoolClass>(
    input: GetPoolUserInput,
  ): Promise<Result<Option<PoolUser<TPool>>, WaldeError>> {
    const engineResult = await resolveUserPoolAdminEngine(this.dependencies, {
      definition: input.definition,
      operation: 'get',
      requiresReadForIdLookup: input.identity.by === 'id',
    });
    if (engineResult.isErr()) {
      return err(engineResult.error);
    }

    const normalized = normalizeEngineIdentity(input.identity);
    const rawResult = await engineResult.value.getUser(normalized);
    if (rawResult.isErr()) {
      return err(rawResult.error);
    }

    if (rawResult.value.isNone()) {
      return ok(none());
    }

    try {
      return ok(some(mapRawPoolUser<TPool>(input.definition, rawResult.value.value)));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
