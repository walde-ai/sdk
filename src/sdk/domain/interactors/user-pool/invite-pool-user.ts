import { type Result, err, ok } from '@/std';
import type { PoolUser } from '@/sdk/domain/entities/pool-user';
import { userPoolUsername, type WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import {
  WaldeUserPoolEngineError,
  WaldeUserPoolUserError,
  type WaldeError,
  toWaldeError,
} from '@/sdk/domain/errors';
import { mapRawPoolUser } from './map-raw-pool-user';
import {
  resolveUserPoolAdminEngine,
  type UserPoolOperationDependencies,
} from './resolve-user-pool-admin-engine';

export interface InvitePoolUserInput {
  readonly definition: UserPoolDefinition;
  readonly email: string;
  readonly name: string | undefined;
  readonly language: string | undefined;
  readonly attributes: Readonly<Record<string, string>>;
  readonly groups: readonly string[];
}

function enrichGroupFailure(
  error: WaldeError,
  params: {
    readonly poolName: string;
    readonly userId: string;
    readonly failedGroup: string;
    readonly remainingGroups: readonly string[];
  },
): WaldeError {
  const remainingList = params.remainingGroups.join(', ');
  const prefix = `User "${params.userId}" was created in user pool "${params.poolName}", but adding group "${params.failedGroup}" failed (groups not added: ${remainingList}): ${error.message}`;
  const details = {
    ...(error.details ?? {}),
    createdUserId: params.userId,
    failedGroup: params.failedGroup,
    remainingGroups: [...params.remainingGroups],
  };

  if (error instanceof WaldeUserPoolUserError) {
    return new WaldeUserPoolUserError(error.reason, prefix, details);
  }
  if (error instanceof WaldeUserPoolEngineError) {
    return new WaldeUserPoolEngineError(error.errorName, prefix, error.cause, details);
  }
  return new WaldeUserPoolEngineError('GroupAssignmentFailed', prefix, error, details);
}

export class InvitePoolUser {
  constructor(private readonly dependencies: UserPoolOperationDependencies) {}

  async execute<TPool extends WaldeUserPoolClass>(
    input: InvitePoolUserInput,
  ): Promise<Result<PoolUser<TPool>, WaldeError>> {
    const uniqueGroups = [...new Set(input.groups)];
    const operation = uniqueGroups.length > 0 ? 'create-with-groups' : 'create';
    const engineResult = await resolveUserPoolAdminEngine(this.dependencies, {
      definition: input.definition,
      operation,
      requiresReadForIdLookup: false,
    });
    if (engineResult.isErr()) {
      return err(engineResult.error);
    }

    const lowerEmail = userPoolUsername(input.email);
    const createdResult = await engineResult.value.createUser({
      email: lowerEmail,
      name: input.name,
      language: input.language,
      attributes: input.attributes,
    });
    if (createdResult.isErr()) {
      return err(createdResult.error);
    }

    const created = createdResult.value;
    for (let i = 0; i < uniqueGroups.length; i += 1) {
      const groupName = uniqueGroups[i];
      const addResult = await engineResult.value.addUserToGroup({
        identity: { by: 'email', value: lowerEmail },
        groupName,
      });
      if (addResult.isErr()) {
        return err(
          enrichGroupFailure(addResult.error, {
            poolName: input.definition.name,
            userId: created.id,
            failedGroup: groupName,
            remainingGroups: uniqueGroups.slice(i),
          }),
        );
      }
    }

    try {
      return ok(
        mapRawPoolUser<TPool>(input.definition, {
          ...created,
          groups: uniqueGroups,
        }),
      );
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
