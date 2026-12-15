import { Future, type Result } from '@/std';
import type { UserPoolPage } from '@/sdk/domain/entities/pool-user';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { type WaldeError, WaldeValidationError } from '@/sdk/domain/errors';
import type { WaldeUserPoolListOperation } from '@/sdk/domain/ports/in/user-pool-operations';
import type { UserPoolFutureDependencies } from './user-pool-future-deps';
import { UserPoolListFuture } from './user-pool-list-future';

const MAX_LIST_LIMIT = 60;

export interface UserPoolUsersFutureParams {
  readonly definition: UserPoolDefinition;
  readonly groupName: string | undefined;
  readonly limit: number | undefined;
  readonly cursor: string | undefined;
}

/**
 * Paginated listing future returned by `userPool(...).users()` and
 * `userPool(...).group(name).users()`. Validates `limit` (integer 1..60) and
 * `cursor` eagerly and delegates execution to `UserPoolListFuture`.
 */
export class UserPoolUsersFuture<TPool extends WaldeUserPoolClass>
  extends Future<UserPoolPage<TPool>, UserPoolUsersFuture<TPool>>
  implements WaldeUserPoolListOperation<TPool>
{
  constructor(
    private readonly dependencies: UserPoolFutureDependencies,
    private readonly params: UserPoolUsersFutureParams,
  ) {
    super({ parent: undefined as unknown as UserPoolUsersFuture<TPool> });
  }

  limit(limit: number): UserPoolUsersFuture<TPool> {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIST_LIMIT) {
      throw new WaldeValidationError(
        `User pool "${this.params.definition.name}" requires list limit to be an integer from 1 to ${MAX_LIST_LIMIT}; received ${JSON.stringify(limit) ?? String(limit)}.`,
        { pool: this.params.definition.name, limit },
      );
    }
    return new UserPoolUsersFuture<TPool>(this.dependencies, {
      ...this.params,
      limit,
    });
  }

  cursor(cursor: string): UserPoolUsersFuture<TPool> {
    if (typeof cursor !== 'string') {
      throw new WaldeValidationError(
        `User pool "${this.params.definition.name}" requires list cursor to be a string.`,
        { pool: this.params.definition.name },
      );
    }
    return new UserPoolUsersFuture<TPool>(this.dependencies, {
      ...this.params,
      cursor,
    });
  }

  async resolve(): Promise<Result<UserPoolPage<TPool>, WaldeError>> {
    return await new UserPoolListFuture<TPool>(this.dependencies, {
      definition: this.params.definition,
      groupName: this.params.groupName,
      limit: this.params.limit,
      cursor: this.params.cursor,
    }).resolve();
  }
}
