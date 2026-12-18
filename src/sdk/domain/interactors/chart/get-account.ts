import { Result, err, none, ok, some } from '@/std';
import type { Option } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { ChartDefinition } from '@/sdk/domain/entities/chart-definition';
import {
  accountPropertiesSortKey,
  accountSortKey,
  validateBook,
  validateCode,
  type WaldeAccount,
} from '@/sdk/domain/entities/chart/account';
import { accountFromItems, attempt, resolveChartEngine, type ChartOperationDependencies } from './chart-operation';

export interface GetAccountInput {
  definition: ChartDefinition;
  book: string;
  code: string;
}

/**
 * Read one account strongly: one table query over its two items, the core
 * item and the properties item that sorts right after it. Resolves to an
 * `Option`, `none` when the code does not exist.
 */
export class GetAccount {
  constructor(private readonly dependencies: ChartOperationDependencies) {}

  async execute(input: GetAccountInput): Promise<Result<Option<WaldeAccount<Record<string, unknown>>>, WaldeError>> {
    const { definition } = input;
    const validated = attempt(() => ({ book: validateBook(definition.name, input.book), code: validateCode(definition.name, input.code) }));
    if (validated.isErr()) {
      return err(validated.unwrapErr());
    }
    const { book, code } = validated.unwrap();
    const engine = await resolveChartEngine(this.dependencies, definition, 'read');
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }
    const page = await engine.unwrap().query({
      partitionValue: book,
      range: { kind: 'between', low: accountSortKey(code), high: accountPropertiesSortKey(code) },
      limit: 2,
    });
    if (page.isErr()) {
      return err(page.unwrapErr());
    }
    const items = page.value.items;
    const core = items.find((item) => item.sk === accountSortKey(code));
    if (core === undefined) {
      return ok(none());
    }
    const properties = items.find((item) => item.sk === accountPropertiesSortKey(code));
    const account = accountFromItems(definition, book, core, properties);
    return account.isErr() ? err(account.unwrapErr()) : ok(some(account.unwrap()));
  }
}
