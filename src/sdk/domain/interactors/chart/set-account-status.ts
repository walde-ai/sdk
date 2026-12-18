import { Result, err } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { ChartDefinition } from '@/sdk/domain/entities/chart-definition';
import { validateBook, validateCode, type WaldeAccount, type WaldeAccountStatus } from '@/sdk/domain/entities/chart/account';
import {
  accountNotFound,
  attempt,
  coreKey,
  nowOf,
  readMutatedAccount,
  resolveChartEngine,
  type ChartOperationDependencies,
} from './chart-operation';

export interface SetAccountStatusInput {
  definition: ChartDefinition;
  book: string;
  code: string;
  status: WaldeAccountStatus;
}

/**
 * Deactivate or reactivate an account: one conditional update of its core
 * item, idempotent. A missing code is `account-not-found`.
 */
export class SetAccountStatus {
  constructor(private readonly dependencies: ChartOperationDependencies) {}

  async execute(input: SetAccountStatusInput): Promise<Result<WaldeAccount<Record<string, unknown>>, WaldeError>> {
    const { definition } = input;
    const validated = attempt(() => ({ book: validateBook(definition.name, input.book), code: validateCode(definition.name, input.code) }));
    if (validated.isErr()) {
      return err(validated.unwrapErr());
    }
    const { book, code } = validated.unwrap();
    const engine = await resolveChartEngine(this.dependencies, definition, 'manage');
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }
    const updated = await engine.unwrap().update({
      key: coreKey(book, code),
      set: { status: input.status, updatedAt: nowOf(this.dependencies) },
      add: {},
      when: { kind: 'exists', attribute: 'code' },
    });
    if (updated.isErr()) {
      return err(updated.unwrapErr());
    }
    if (updated.value.outcome === 'condition-failed') {
      return err(accountNotFound(definition, book, code));
    }
    return await readMutatedAccount(engine.unwrap(), definition, book, code);
  }
}
