import { type Result, err } from '@/std';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import type { WaldeError } from '@/sdk/domain/errors';
import type { UserPoolAdminIdentity } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import { normalizeEngineIdentity } from './map-raw-pool-user';
import {
  resolveUserPoolAdminEngine,
  type UserPoolOperationDependencies,
} from './resolve-user-pool-admin-engine';

export interface AddPoolUserToGroupInput {
  readonly definition: UserPoolDefinition;
  readonly identity: UserPoolAdminIdentity;
  readonly groupName: string;
}

export class AddPoolUserToGroup {
  constructor(private readonly dependencies: UserPoolOperationDependencies) {}

  async execute(input: AddPoolUserToGroupInput): Promise<Result<void, WaldeError>> {
    const engineResult = await resolveUserPoolAdminEngine(this.dependencies, {
      definition: input.definition,
      operation: 'group.add',
      requiresReadForIdLookup: input.identity.by === 'id',
    });
    if (engineResult.isErr()) {
      return err(engineResult.error);
    }

    return await engineResult.value.addUserToGroup({
      identity: normalizeEngineIdentity(input.identity),
      groupName: input.groupName,
    });
  }
}
