import { Result, err, ok } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeChartError } from '@/sdk/domain/errors';
import type { ChartDefinition } from '@/sdk/domain/entities/chart-definition';
import type { StoreAttributes } from '@/sdk/domain/entities/store-definition';
import type { StoreSortKeyRangeNode } from '@/sdk/domain/entities/store-condition';
import {
  ACCOUNT_IDENTIFIER_PATTERN,
  ACCOUNT_PAGE_DEFAULT,
  ACCOUNT_PAGE_MAX,
  accountPropertiesSortKey,
  validateBook,
  type WaldeAccount,
  type WaldeAccountPage,
} from '@/sdk/domain/entities/chart/account';
import { accountFromItems, attempt, resolveChartEngine, type ChartOperationDependencies } from './chart-operation';

export interface ListAccountsInput {
  definition: ChartDefinition;
  book: string;
  /** 1 to 100; 50 by default. */
  limit?: number;
  /** The `nextCursor` of the previous page, or `''` for the first. */
  cursor?: string;
}

const CORE_PREFIX = 'A#';

/**
 * List one page of a book's accounts in code order, read strongly. The
 * book's partition is queried in sort-key order, where each core item is
 * followed by its properties item; the page pairs them. The cursor is the
 * code of the last account returned, and the next page starts after that
 * account's properties item. `nextCursor` is `''` on the last page.
 */
export class ListAccounts {
  constructor(private readonly dependencies: ChartOperationDependencies) {}

  async execute(input: ListAccountsInput): Promise<Result<WaldeAccountPage<Record<string, unknown>>, WaldeError>> {
    const { definition } = input;
    const limit = input.limit ?? ACCOUNT_PAGE_DEFAULT;
    const cursor = input.cursor ?? '';
    const validated = attempt(() => {
      const book = validateBook(definition.name, input.book);
      if (!Number.isInteger(limit) || limit < 1 || limit > ACCOUNT_PAGE_MAX) {
        throw new WaldeChartError('invalid-account', `Chart "${definition.name}" lists 1 to ${ACCOUNT_PAGE_MAX} accounts per page; received ${String(limit)}.`, { chart: definition.name, field: 'limit' });
      }
      if (cursor !== '' && !ACCOUNT_IDENTIFIER_PATTERN.test(cursor)) {
        throw new WaldeChartError('invalid-account', `Chart "${definition.name}" received a cursor that no page returned.`, { chart: definition.name, field: 'cursor' });
      }
      return book;
    });
    if (validated.isErr()) {
      return err(validated.unwrapErr());
    }
    const book = validated.unwrap();
    const engineResult = await resolveChartEngine(this.dependencies, definition, 'read');
    if (engineResult.isErr()) {
      return err(engineResult.unwrapErr());
    }
    const engine = engineResult.unwrap();

    const range: StoreSortKeyRangeNode = cursor === ''
      ? { kind: 'beginsWith', prefix: CORE_PREFIX }
      : { kind: 'compare', operator: 'gt', value: accountPropertiesSortKey(cursor) };
    const items: StoreAttributes[] = [];
    let engineCursor = '';
    // One account more than the page, so the last page knows it is the last.
    const wantedCores = limit + 1;
    for (;;) {
      const page = await engine.query({ partitionValue: book, range, limit: 2 * wantedCores, cursor: engineCursor === '' ? undefined : engineCursor });
      if (page.isErr()) {
        return err(page.unwrapErr());
      }
      items.push(...page.value.items);
      engineCursor = page.value.nextCursor;
      const cores = items.filter((item) => !String(item.sk).endsWith('#P')).length;
      if (engineCursor === '' || cores > wantedCores) {
        break;
      }
    }

    const accounts: WaldeAccount<Record<string, unknown>>[] = [];
    let more = false;
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (String(item.sk).endsWith('#P')) {
        continue;
      }
      if (accounts.length === limit) {
        more = true;
        break;
      }
      const next = items[index + 1];
      const properties = next !== undefined && next.sk === accountPropertiesSortKey(String(item.code)) ? next : undefined;
      const account = accountFromItems(definition, book, item, properties);
      if (account.isErr()) {
        return err(account.unwrapErr());
      }
      accounts.push(account.unwrap());
    }
    return ok({ items: accounts, nextCursor: more ? accounts[accounts.length - 1].code : '' });
  }
}
