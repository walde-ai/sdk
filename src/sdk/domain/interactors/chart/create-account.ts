import { Result, err, ok } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeChartError } from '@/sdk/domain/errors';
import type { ChartDefinition } from '@/sdk/domain/entities/chart-definition';
import {
  ACCOUNT_COMPARED_FIELDS,
  ACCOUNT_ITEM_SCHEMA_VERSION,
  jsonEqual,
  validateAccountInput,
  validateBook,
  type WaldeAccount,
  type WaldeAccountCreateResult,
} from '@/sdk/domain/entities/chart/account';
import { transactStoreOperationsWithRetry } from '@/sdk/domain/interactors/store/run-store-transaction';
import {
  accountFromItems,
  attempt,
  coreKey,
  nowOf,
  propertiesKey,
  readAccountStrongly,
  resolveChartEngine,
  type ChartOperationDependencies,
} from './chart-operation';

export interface CreateAccountInput {
  definition: ChartDefinition;
  book: string;
  account: unknown;
}

/**
 * Create an account, idempotent by code. One transaction creates the core
 * item and the properties item, so an account is never half created. When
 * the code exists, both items are read strongly: an account whose given
 * fields all equal the stored ones answers `existing`; any other answers
 * `account-conflict` naming the fields that differ.
 */
export class CreateAccount {
  constructor(private readonly dependencies: ChartOperationDependencies) {}

  async execute(input: CreateAccountInput): Promise<Result<WaldeAccountCreateResult<Record<string, unknown>>, WaldeError>> {
    const { definition } = input;
    const validated = attempt(() => ({
      book: validateBook(definition.name, input.book),
      fields: validateAccountInput(definition.name, input.account),
    }));
    if (validated.isErr()) {
      return err(validated.unwrapErr());
    }
    const { book, fields } = validated.unwrap();
    const prepared = definition.prepareProperties(fields.properties);
    if (prepared.isErr()) {
      return err(prepared.unwrapErr());
    }
    const engine = await resolveChartEngine(this.dependencies, definition, 'manage');
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }
    const transactionEngine = await this.dependencies.engineFactory.transactionEngine();
    if (transactionEngine.isErr()) {
      return err(transactionEngine.unwrapErr());
    }

    const now = nowOf(this.dependencies);
    const core = {
      code: fields.code,
      name: fields.name,
      type: fields.type,
      normalBalance: fields.normalBalance,
      currency: fields.currency,
      status: 'active',
      createdAt: now,
      updatedAt: now,
      schemaVersion: ACCOUNT_ITEM_SCHEMA_VERSION,
    };
    const propertiesItem = {
      propertiesJson: prepared.value.json,
      propertiesVersion: prepared.value.version,
      revision: 1,
      updatedAt: now,
      schemaVersion: ACCOUNT_ITEM_SCHEMA_VERSION,
    };
    const committed = await transactStoreOperationsWithRetry(transactionEngine.unwrap(), [
      { kind: 'create', table: definition.table, key: coreKey(book, fields.code), attributes: core },
      { kind: 'create', table: definition.table, key: propertiesKey(book, fields.code), attributes: propertiesItem },
    ], this.dependencies);
    if (committed.isErr()) {
      return err(committed.unwrapErr());
    }
    if (committed.value.outcome === 'committed') {
      const account = accountFromItems(definition, book, core, propertiesItem);
      return account.isErr() ? err(account.unwrapErr()) : ok({ outcome: 'created', account: account.unwrap() });
    }

    const stored = await readAccountStrongly(engine.unwrap(), definition, book, fields.code);
    if (stored.isErr()) {
      return err(stored.unwrapErr());
    }
    if (stored.value.isNone()) {
      return err(new WaldeChartError(
        'contention',
        `Chart "${definition.name}" could not create the account "${fields.code}" in book "${book}": the code was taken and released while it was created. Retry the create.`,
        { chart: definition.name, book, code: fields.code },
      ));
    }
    const existing = stored.value.value;
    const given: Record<string, unknown> = { ...fields, properties: prepared.value.value };
    const differing = ACCOUNT_COMPARED_FIELDS.filter((field) => {
      if (field === 'properties' && !fields.propertiesGiven) {
        return false;
      }
      return !jsonEqual(given[field], (existing as WaldeAccount<unknown> & Record<string, unknown>)[field]);
    });
    if (differing.length === 0) {
      return ok({ outcome: 'existing', account: existing });
    }
    return err(new WaldeChartError(
      'account-conflict',
      `Chart "${definition.name}": account "${fields.code}" in book "${book}" exists with different values of: ${differing.join(', ')}`,
      { chart: definition.name, book, code: fields.code, fields: [...differing] },
    ));
  }
}
