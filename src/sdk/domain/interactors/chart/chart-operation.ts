import { Result, err, none, ok, some } from '@/std';
import type { Option } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeChartAccessError, WaldeChartError } from '@/sdk/domain/errors';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { WaldeChartCapability } from '@/sdk/domain/entities/grant/chart-grant';
import type { ChartDefinition } from '@/sdk/domain/entities/chart-definition';
import type { StoreAttributes, StoreKey } from '@/sdk/domain/entities/store-definition';
import {
  accountPropertiesSortKey,
  accountSortKey,
  type WaldeAccount,
  type WaldeAccountStatus,
  type WaldeAccountType,
  type WaldeNormalBalance,
} from '@/sdk/domain/entities/chart/account';
import type { IStoreEngine, IStoreEngineFactory } from '@/sdk/domain/ports/out/store-engine';
import type { StoreTransactionRetryDependencies } from '@/sdk/domain/interactors/store/run-store-transaction';

/**
 * What every chart operation receives: the engine factory (a chart has no
 * engine of its own, its table goes through the store engines), the grant
 * set of the handler, the retry seams of `patch`, and a clock.
 */
export interface ChartOperationDependencies extends StoreTransactionRetryDependencies {
  engineFactory: IStoreEngineFactory;
  grants: WaldeGrantSet;
  /** The current time; `new Date()` by default, injectable for tests. */
  now?: () => Date;
}

export const defaultSleep = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));

export function nowOf(dependencies: ChartOperationDependencies): string {
  return (dependencies.now ?? ((): Date => new Date()))().toISOString();
}

/**
 * The runtime access guard of the chart data plane: the handler must grant
 * the operation's capability on that exact chart class.
 */
export function guardChartAccess(definition: ChartDefinition, capability: WaldeChartCapability, grants: WaldeGrantSet): WaldeChartAccessError | null {
  if (grants.covers(definition.chartClass, capability)) {
    return null;
  }
  return new WaldeChartAccessError(
    `The Cloud API handler ${grants.handlerName} does not grant ${capability} on the chart "${definition.name}". Add ${definition.chartClass.name}.grant().${capability}() to its readonly permissions.`,
    {
      handler: grants.handlerName,
      chart: definition.name,
      chartClass: definition.chartClass.name,
      capability,
      grantedCapabilities: [...grants.capabilitiesOf(definition.chartClass)],
    },
  );
}

/** Guard, then resolve the engine of the chart's table. */
export async function resolveChartEngine(
  dependencies: ChartOperationDependencies,
  definition: ChartDefinition,
  capability: WaldeChartCapability,
): Promise<Result<IStoreEngine, WaldeError>> {
  const refused = guardChartAccess(definition, capability, dependencies.grants);
  if (refused !== null) {
    return err(refused);
  }
  return await dependencies.engineFactory.engineOf(definition.table);
}

export function coreKey(book: string, code: string): StoreKey {
  return { name: 'pk', value: book, sort: { name: 'sk', value: accountSortKey(code) } };
}

export function propertiesKey(book: string, code: string): StoreKey {
  return { name: 'pk', value: book, sort: { name: 'sk', value: accountPropertiesSortKey(code) } };
}

/** Run a step that throws `WaldeChartError` on a broken rule, answering the error instead. */
export function attempt<T>(step: () => T): Result<T, WaldeError> {
  try {
    return ok(step());
  } catch (error) {
    if (error instanceof WaldeChartError) {
      return err(error);
    }
    throw error;
  }
}

export function accountNotFound(definition: ChartDefinition, book: string, code: string): WaldeChartError {
  return new WaldeChartError(
    'account-not-found',
    `No account "${code}" in book "${book}" of chart "${definition.name}".`,
    { chart: definition.name, book, code },
  );
}

function readJson(value: unknown): unknown {
  if (typeof value !== 'string') {
    return {};
  }
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

/**
 * Build the account from its core item and its properties item, running the
 * properties through the chart's `upgrade` chain. `updatedAt` is the later
 * of the two items'.
 */
export function accountFromItems(
  definition: ChartDefinition,
  book: string,
  core: StoreAttributes,
  propertiesItem: StoreAttributes | undefined,
): Result<WaldeAccount<Record<string, unknown>>, WaldeChartError> {
  const code = String(core.code);
  const properties = definition.resolveProperties(
    readJson(propertiesItem?.propertiesJson),
    typeof propertiesItem?.propertiesVersion === 'string' ? propertiesItem.propertiesVersion : '',
    `account "${code}" in book "${book}"`,
  );
  if (properties.isErr()) {
    return err(properties.unwrapErr());
  }
  const coreUpdatedAt = String(core.updatedAt ?? '');
  const propertiesUpdatedAt = typeof propertiesItem?.updatedAt === 'string' ? propertiesItem.updatedAt : '';
  return ok(Object.freeze({
    book,
    code,
    name: String(core.name),
    type: core.type as WaldeAccountType,
    normalBalance: core.normalBalance as WaldeNormalBalance,
    currency: String(core.currency),
    status: core.status as WaldeAccountStatus,
    properties: properties.unwrap(),
    createdAt: String(core.createdAt ?? ''),
    updatedAt: propertiesUpdatedAt > coreUpdatedAt ? propertiesUpdatedAt : coreUpdatedAt,
  }));
}

/**
 * Read one account strongly, both items with consistent `GetItem`s: what a
 * mutation reads before or after it writes.
 */
export async function readAccountStrongly(
  engine: IStoreEngine,
  definition: ChartDefinition,
  book: string,
  code: string,
): Promise<Result<Option<WaldeAccount<Record<string, unknown>>>, WaldeError>> {
  const core = await engine.get(coreKey(book, code), { consistent: true });
  if (core.isErr()) {
    return err(core.unwrapErr());
  }
  if (core.value.isNone()) {
    return ok(none());
  }
  const properties = await engine.get(propertiesKey(book, code), { consistent: true });
  if (properties.isErr()) {
    return err(properties.unwrapErr());
  }
  const account = accountFromItems(definition, book, core.value.value, properties.value.isNone() ? undefined : properties.value.value);
  return account.isErr() ? err(account.unwrapErr()) : ok(some(account.unwrap()));
}

/** Read the account a mutation just changed; a missing one is `account-not-found`. */
export async function readMutatedAccount(
  engine: IStoreEngine,
  definition: ChartDefinition,
  book: string,
  code: string,
): Promise<Result<WaldeAccount<Record<string, unknown>>, WaldeError>> {
  const read = await readAccountStrongly(engine, definition, book, code);
  if (read.isErr()) {
    return err(read.unwrapErr());
  }
  return read.value.isNone() ? err(accountNotFound(definition, book, code)) : ok(read.value.value);
}
