import { Future, Result, err } from '@/std';
import type { Option } from '@/std';
import { WaldeValidationError, toWaldeError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { ChartDefinition } from '@/sdk/domain/entities/chart-definition';
import type { WaldeAccount, WaldeAccountCreateResult, WaldeAccountPage, WaldeAccountStatus } from '@/sdk/domain/entities/chart/account';
import type { IStoreEngineFactory } from '@/sdk/domain/ports/out/store-engine';
import type { ChartOperationDependencies } from '@/sdk/domain/interactors/chart/chart-operation';
import { CreateAccount } from '@/sdk/domain/interactors/chart/create-account';
import { GetAccount } from '@/sdk/domain/interactors/chart/get-account';
import { ListAccounts } from '@/sdk/domain/interactors/chart/list-accounts';
import { RenameAccount } from '@/sdk/domain/interactors/chart/rename-account';
import { SetAccountProperties } from '@/sdk/domain/interactors/chart/set-account-properties';
import { PatchAccountProperties } from '@/sdk/domain/interactors/chart/patch-account-properties';
import { SetAccountStatus } from '@/sdk/domain/interactors/chart/set-account-status';

type AnyAccount = WaldeAccount<Record<string, unknown>>;

/**
 * What every chart future needs: the engine factory, read when the future
 * resolves so a factory installed later is honoured, and the handler's
 * validated grant set.
 */
export interface ChartFutureDependencies {
  engineFactory: () => IStoreEngineFactory;
  grants: WaldeGrantSet;
}

function operationDependencies(dependencies: ChartFutureDependencies): ChartOperationDependencies {
  return { engineFactory: dependencies.engineFactory(), grants: dependencies.grants };
}

/** A terminal chart future: resolves by running one interactor. */
export class ChartOperationFuture<T> extends Future<T, undefined> {
  constructor(private readonly run: () => Promise<Result<T, WaldeError>>) {
    super({ parent: undefined });
  }

  async resolve(): Promise<Result<T, WaldeError>> {
    try {
      return await this.run();
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/** `book(id).list()`: immutable, `limit` and `cursor` each return a new future. */
export class AccountListFuture extends Future<WaldeAccountPage<Record<string, unknown>>, undefined> {
  constructor(
    private readonly dependencies: ChartFutureDependencies,
    private readonly params: { definition: ChartDefinition; book: string; limit?: number; cursor?: string },
  ) {
    super({ parent: undefined });
  }

  limit(limit: number): AccountListFuture {
    return new AccountListFuture(this.dependencies, { ...this.params, limit });
  }

  cursor(cursor: string): AccountListFuture {
    return new AccountListFuture(this.dependencies, { ...this.params, cursor });
  }

  async resolve(): Promise<Result<WaldeAccountPage<Record<string, unknown>>, WaldeError>> {
    try {
      return await new ListAccounts(operationDependencies(this.dependencies)).execute(this.params);
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/** `account(code).properties()`: navigation to `set` and `patch`. */
export class AccountPropertiesFuture {
  constructor(
    private readonly dependencies: ChartFutureDependencies,
    private readonly params: { definition: ChartDefinition; book: string; code: string },
  ) {}

  set(properties: unknown): ChartOperationFuture<AnyAccount> {
    return new ChartOperationFuture(() => new SetAccountProperties(operationDependencies(this.dependencies)).execute({ ...this.params, properties }));
  }

  patch(patch: unknown): ChartOperationFuture<AnyAccount> {
    return new ChartOperationFuture(() => new PatchAccountProperties(operationDependencies(this.dependencies)).execute({ ...this.params, patch }));
  }
}

/** `book(id).account(code)`: the operations of one account. */
export class AccountFuture extends Future<never, undefined> {
  constructor(
    private readonly dependencies: ChartFutureDependencies,
    private readonly params: { definition: ChartDefinition; book: string; code: string },
  ) {
    super({ parent: undefined });
  }

  get(): ChartOperationFuture<Option<AnyAccount>> {
    return new ChartOperationFuture(() => new GetAccount(operationDependencies(this.dependencies)).execute(this.params));
  }

  rename(input: { readonly name: string }): ChartOperationFuture<AnyAccount> {
    return new ChartOperationFuture(() => new RenameAccount(operationDependencies(this.dependencies)).execute({ ...this.params, name: input?.name }));
  }

  properties(): AccountPropertiesFuture {
    return new AccountPropertiesFuture(this.dependencies, this.params);
  }

  deactivate(): ChartOperationFuture<AnyAccount> {
    return this.status('deactivated');
  }

  reactivate(): ChartOperationFuture<AnyAccount> {
    return this.status('active');
  }

  private status(status: WaldeAccountStatus): ChartOperationFuture<AnyAccount> {
    return new ChartOperationFuture(() => new SetAccountStatus(operationDependencies(this.dependencies)).execute({ ...this.params, status }));
  }

  async resolve(): Promise<Result<never, WaldeValidationError>> {
    return err(new WaldeValidationError(
      `Account "${this.params.code}" of chart "${this.params.definition.name}" is reached through one of its operations: call .get(), .rename({ name }), .properties().set(...), .properties().patch(...), .deactivate() or .reactivate() and resolve the future that returns.`,
      { chart: this.params.definition.name },
    ));
  }
}

/** `chart(Chart).book(id)`: the accounts of one book. */
export class ChartBookFuture extends Future<never, undefined> {
  constructor(
    private readonly dependencies: ChartFutureDependencies,
    private readonly params: { definition: ChartDefinition; book: string },
  ) {
    super({ parent: undefined });
  }

  list(): AccountListFuture {
    return new AccountListFuture(this.dependencies, this.params);
  }

  create(account: unknown): ChartOperationFuture<WaldeAccountCreateResult<Record<string, unknown>>> {
    return new ChartOperationFuture(() => new CreateAccount(operationDependencies(this.dependencies)).execute({ ...this.params, account }));
  }

  account(code: string): AccountFuture {
    return new AccountFuture(this.dependencies, { ...this.params, code });
  }

  async resolve(): Promise<Result<never, WaldeValidationError>> {
    return err(new WaldeValidationError(
      `Book "${this.params.book}" of chart "${this.params.definition.name}" is reached through one of its operations: call .list(), .create(account) or .account(code) and resolve the future that returns.`,
      { chart: this.params.definition.name },
    ));
  }
}

/** Navigation future returned by `this.cloud().chart(Chart)`, bound to the chart's definition and the handler's grants. */
export class ChartFuture extends Future<never, undefined> {
  constructor(
    private readonly dependencies: ChartFutureDependencies,
    private readonly definition: ChartDefinition,
  ) {
    super({ parent: undefined });
  }

  /** The chart's definition, as its class declares it. */
  get chartDefinition(): ChartDefinition {
    return this.definition;
  }

  book(id: string): ChartBookFuture {
    return new ChartBookFuture(this.dependencies, { definition: this.definition, book: id });
  }

  async resolve(): Promise<Result<never, WaldeValidationError>> {
    return err(new WaldeValidationError(
      `Chart "${this.definition.name}" is reached through a book: call .book(id) and one of its operations.`,
      { chart: this.definition.name },
    ));
  }
}
