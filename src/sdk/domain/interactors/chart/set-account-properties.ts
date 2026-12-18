import { Result, err } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { ChartDefinition } from '@/sdk/domain/entities/chart-definition';
import { ACCOUNT_ITEM_SCHEMA_VERSION, validateBook, validateCode, type WaldeAccount } from '@/sdk/domain/entities/chart/account';
import {
  accountNotFound,
  attempt,
  nowOf,
  propertiesKey,
  readMutatedAccount,
  resolveChartEngine,
  type ChartOperationDependencies,
} from './chart-operation';

export interface SetAccountPropertiesInput {
  definition: ChartDefinition;
  book: string;
  code: string;
  properties: unknown;
}

/**
 * Replace an account's properties: validated against the chart's current
 * version, then written to the properties item with its `revision` raised
 * by one. A missing code is `account-not-found`.
 */
export class SetAccountProperties {
  constructor(private readonly dependencies: ChartOperationDependencies) {}

  async execute(input: SetAccountPropertiesInput): Promise<Result<WaldeAccount<Record<string, unknown>>, WaldeError>> {
    const { definition } = input;
    const validated = attempt(() => ({ book: validateBook(definition.name, input.book), code: validateCode(definition.name, input.code) }));
    if (validated.isErr()) {
      return err(validated.unwrapErr());
    }
    const { book, code } = validated.unwrap();
    const prepared = definition.prepareProperties(input.properties);
    if (prepared.isErr()) {
      return err(prepared.unwrapErr());
    }
    const engine = await resolveChartEngine(this.dependencies, definition, 'manage');
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }
    const updated = await engine.unwrap().update({
      key: propertiesKey(book, code),
      set: {
        propertiesJson: prepared.value.json,
        propertiesVersion: prepared.value.version,
        updatedAt: nowOf(this.dependencies),
        schemaVersion: ACCOUNT_ITEM_SCHEMA_VERSION,
      },
      add: { revision: 1 },
      when: { kind: 'exists', attribute: 'revision' },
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
