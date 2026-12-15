import { type Result, err } from '@/std';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import type { UserPoolOperationName } from '@/sdk/domain/entities/user-pool-grant';
import type { WaldeError } from '@/sdk/domain/errors';
import type {
  IUserPoolAdminEngine,
  IUserPoolAdminEngineFactory,
} from '@/sdk/domain/ports/out/user-pool-admin-engine';
import { guardUserPoolAccess } from './guard-user-pool-access';

export interface UserPoolOperationDependencies {
  readonly engineFactory: IUserPoolAdminEngineFactory;
  readonly grants: WaldeGrantSet;
}

export interface ResolveUserPoolAdminEngineInput {
  readonly definition: UserPoolDefinition;
  readonly operation: UserPoolOperationName;
  readonly requiresReadForIdLookup: boolean;
}

/**
 * Runs the runtime access guard before resolving the user-pool admin engine.
 */
export async function resolveUserPoolAdminEngine(
  dependencies: UserPoolOperationDependencies,
  input: ResolveUserPoolAdminEngineInput,
): Promise<Result<IUserPoolAdminEngine, WaldeError>> {
  const refused = guardUserPoolAccess({
    definition: input.definition,
    operation: input.operation,
    grants: dependencies.grants,
    requiresReadForIdLookup: input.requiresReadForIdLookup,
  });
  if (refused !== null) {
    return err(refused);
  }
  return await dependencies.engineFactory.engineOf(input.definition);
}
