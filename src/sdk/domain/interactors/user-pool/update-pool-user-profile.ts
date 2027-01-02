import { type Result, err } from '@/std';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import type { WaldeError } from '@/sdk/domain/errors';
import type { UserPoolAdminIdentity } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import { normalizeEngineIdentity } from './map-raw-pool-user';
import {
  resolveUserPoolAdminEngine,
  type UserPoolOperationDependencies,
} from './resolve-user-pool-admin-engine';

export interface UpdatePoolUserProfileInput {
  readonly definition: UserPoolDefinition;
  readonly identity: UserPoolAdminIdentity;
  readonly name: string | undefined;
  readonly language: string | undefined;
  readonly attributes: Readonly<Record<string, string>>;
}

export class UpdatePoolUserProfile {
  constructor(private readonly dependencies: UserPoolOperationDependencies) {}

  async execute(input: UpdatePoolUserProfileInput): Promise<Result<void, WaldeError>> {
    const engineResult = await resolveUserPoolAdminEngine(this.dependencies, {
      definition: input.definition,
      operation: 'update',
      requiresReadForIdLookup: input.identity.by === 'id',
    });
    if (engineResult.isErr()) {
      return err(engineResult.error);
    }

    return await engineResult.value.updateUserAttributes({
      identity: normalizeEngineIdentity(input.identity),
      name: input.name,
      language: input.language,
      attributes: input.attributes,
    });
  }
}
