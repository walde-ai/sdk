import { Result, err } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { ChartDefinition } from '@/sdk/domain/entities/chart-definition';
import { validateAccountName, validateBook, validateCode, type WaldeAccount } from '@/sdk/domain/entities/chart/account';
import {
  accountNotFound,
  attempt,
  coreKey,
  nowOf,
  readMutatedAccount,
  resolveChartEngine,
  type ChartOperationDependencies,
} from './chart-operation';

export interface RenameAccountInput {
  definition: ChartDefinition;
  book: string;
  code: string;
  name: unknown;
}

/** Rename an account: one conditional update of its core item; a missing code is `account-not-found`. */
export class RenameAccount {
  constructor(private readonly dependencies: ChartOperationDependencies) {}

  async execute(input: RenameAccountInput): Promise<Result<WaldeAccount<Record<string, unknown>>, WaldeError>> {
    const { definition } = input;
    const validated = attempt(() => ({
      book: validateBook(definition.name, input.book),
      code: validateCode(definition.name, input.code),
      name: validateAccountName(definition.name, input.name),
    }));
    if (validated.isErr()) {
      return err(validated.unwrapErr());
    }
    const { book, code, name } = validated.unwrap();
    const engine = await resolveChartEngine(this.dependencies, definition, 'manage');
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }
    const updated = await engine.unwrap().update({
      key: coreKey(book, code),
      set: { name, updatedAt: nowOf(this.dependencies) },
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
