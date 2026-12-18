import { Result, err } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeChartError } from '@/sdk/domain/errors';
import type { ChartDefinition } from '@/sdk/domain/entities/chart-definition';
import { ACCOUNT_ITEM_SCHEMA_VERSION, validateBook, validateCode, type WaldeAccount } from '@/sdk/domain/entities/chart/account';
import { applyJsonMergePatch } from '@/sdk/domain/entities/chart/json-merge-patch';
import { STORE_TRANSACTION_RETRY, storeTransactionBackoffMs } from '@/sdk/domain/entities/store-transaction-retry';
import {
  accountNotFound,
  attempt,
  defaultSleep,
  nowOf,
  propertiesKey,
  readMutatedAccount,
  resolveChartEngine,
  type ChartOperationDependencies,
} from './chart-operation';

export interface PatchAccountPropertiesInput {
  definition: ChartDefinition;
  book: string;
  code: string;
  patch: unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Apply a JSON Merge Patch (RFC 7396) to an account's properties. A merge
 * cannot run inside DynamoDB, so this is optimistic locking: read the
 * properties item strongly, upgrade it to the current version, merge,
 * validate, then update it only while its `revision` is the one read. A
 * concurrent write fails the condition, and the patch retries with the
 * store transaction budget (8 attempts, full jitter from 25 ms, 1 s cap)
 * before resolving to `contention`.
 */
export class PatchAccountProperties {
  constructor(private readonly dependencies: ChartOperationDependencies) {}

  async execute(input: PatchAccountPropertiesInput): Promise<Result<WaldeAccount<Record<string, unknown>>, WaldeError>> {
    const { definition } = input;
    const validated = attempt(() => {
      const book = validateBook(definition.name, input.book);
      const code = validateCode(definition.name, input.code);
      if (!isPlainObject(input.patch)) {
        throw new WaldeChartError('invalid-account', `Chart "${definition.name}" refused the patch: a properties patch must be a JSON object.`, { chart: definition.name, field: 'patch' });
      }
      return { book, code };
    });
    if (validated.isErr()) {
      return err(validated.unwrapErr());
    }
    const { book, code } = validated.unwrap();
    const engineResult = await resolveChartEngine(this.dependencies, definition, 'manage');
    if (engineResult.isErr()) {
      return err(engineResult.unwrapErr());
    }
    const engine = engineResult.unwrap();
    const policy = this.dependencies.policy ?? STORE_TRANSACTION_RETRY;
    const sleep = this.dependencies.sleep ?? defaultSleep;
    const random = this.dependencies.random ?? Math.random;
    const key = propertiesKey(book, code);
    const where = `account "${code}" in book "${book}"`;

    for (let attemptIndex = 0; attemptIndex < policy.attempts; attemptIndex += 1) {
      if (attemptIndex > 0) {
        await sleep(storeTransactionBackoffMs(policy, attemptIndex - 1, random));
      }
      const read = await engine.get(key, { consistent: true });
      if (read.isErr()) {
        return err(read.unwrapErr());
      }
      if (read.value.isNone()) {
        return err(accountNotFound(definition, book, code));
      }
      const item = read.value.value;
      let stored: unknown;
      try {
        stored = typeof item.propertiesJson === 'string' ? JSON.parse(item.propertiesJson) : {};
      } catch {
        stored = {};
      }
      const current = definition.resolveProperties(stored, typeof item.propertiesVersion === 'string' ? item.propertiesVersion : '', where);
      if (current.isErr()) {
        return err(current.unwrapErr());
      }
      const prepared = definition.prepareProperties(applyJsonMergePatch(current.unwrap(), input.patch));
      if (prepared.isErr()) {
        return err(prepared.unwrapErr());
      }
      const revision = typeof item.revision === 'bigint' ? Number(item.revision) : Number(item.revision ?? 0);
      const updated = await engine.update({
        key,
        set: {
          propertiesJson: prepared.value.json,
          propertiesVersion: prepared.value.version,
          updatedAt: nowOf(this.dependencies),
          schemaVersion: ACCOUNT_ITEM_SCHEMA_VERSION,
        },
        add: { revision: 1 },
        when: { kind: 'compare', attribute: 'revision', operator: 'eq', value: revision },
      });
      if (updated.isErr()) {
        return err(updated.unwrapErr());
      }
      if (updated.value.outcome === 'updated') {
        return await readMutatedAccount(engine, definition, book, code);
      }
    }
    return err(new WaldeChartError(
      'contention',
      `Chart "${definition.name}" could not patch the properties of ${where}: concurrent writes changed them ${policy.attempts} times in a row; nothing was written. Retry later.`,
      { chart: definition.name, book, code, attempts: policy.attempts },
    ));
  }
}
