import { type Result, err, ok } from '@/std';
import type { UserPoolPage } from '@/sdk/domain/entities/pool-user';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { type WaldeError, toWaldeError } from '@/sdk/domain/errors';
import { mapRawPoolUserSummary } from './map-raw-pool-user';
import {
  resolveUserPoolAdminEngine,
  type UserPoolOperationDependencies,
} from './resolve-user-pool-admin-engine';

export interface ListPoolGroupUsersInput {
  readonly definition: UserPoolDefinition;
  readonly groupName: string;
  readonly limit: number | undefined;
  readonly cursor: string | undefined;
}

export class ListPoolGroupUsers {
  constructor(private readonly dependencies: UserPoolOperationDependencies) {}

  async execute<TPool extends WaldeUserPoolClass>(
    input: ListPoolGroupUsersInput,
  ): Promise<Result<UserPoolPage<TPool>, WaldeError>> {
    const engineResult = await resolveUserPoolAdminEngine(this.dependencies, {
      definition: input.definition,
      operation: 'group.users',
      requiresReadForIdLookup: false,
    });
    if (engineResult.isErr()) {
      return err(engineResult.error);
    }

    const pageResult = await engineResult.value.listUsersInGroup({
      groupName: input.groupName,
      limit: input.limit,
      cursor: input.cursor,
    });
    if (pageResult.isErr()) {
      return err(pageResult.error);
    }

    try {
      const items = Object.freeze(
        pageResult.value.items.map((item) => mapRawPoolUserSummary<TPool>(input.definition, item)),
      );
      return ok(Object.freeze({ items, nextCursor: pageResult.value.nextCursor }));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
