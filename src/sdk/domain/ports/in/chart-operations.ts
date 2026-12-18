import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { ChartProperties, WaldeChartOfAccountsClass } from '@/sdk/domain/entities/chart-of-accounts';
import type {
  WaldeAccount,
  WaldeAccountCreateResult,
  WaldeAccountInput,
  WaldeAccountPage,
} from '@/sdk/domain/entities/chart/account';
import type { WaldeJsonMergePatch } from '@/sdk/domain/entities/chart/json-merge-patch';

/** A terminal chart operation: resolve it to run it. */
export interface WaldeChartResolvable<T> {
  resolve(): Promise<Result<T, WaldeError>>;
}

/** `list()`: one page of a book's accounts in code order, bounded by `limit` (1 to 100) and resumed by `cursor`. */
export interface WaldeAccountListOperation<TProperties> extends WaldeChartResolvable<WaldeAccountPage<TProperties>> {
  limit(limit: number): WaldeAccountListOperation<TProperties>;
  cursor(cursor: string): WaldeAccountListOperation<TProperties>;
}

/** `properties()`: replace them with `set`, or merge an RFC 7396 patch into them with `patch`. */
export interface WaldeAccountPropertiesOperations<TProperties> {
  set(properties: TProperties): WaldeChartResolvable<WaldeAccount<TProperties>>;
  patch(patch: WaldeJsonMergePatch<TProperties>): WaldeChartResolvable<WaldeAccount<TProperties>>;
}

/** The operations of one account, `account(code)`. */
export interface WaldeAccountOperations<TChartClass extends WaldeChartOfAccountsClass> {
  get(): WaldeChartResolvable<Option<WaldeAccount<ChartProperties<TChartClass>>>>;
  rename(input: { readonly name: string }): WaldeChartResolvable<WaldeAccount<ChartProperties<TChartClass>>>;
  properties(): WaldeAccountPropertiesOperations<ChartProperties<TChartClass>>;
  deactivate(): WaldeChartResolvable<WaldeAccount<ChartProperties<TChartClass>>>;
  reactivate(): WaldeChartResolvable<WaldeAccount<ChartProperties<TChartClass>>>;
}

/** The operations of one book of a chart, `book(id)`. */
export interface WaldeChartBookOperations<TChartClass extends WaldeChartOfAccountsClass> {
  list(): WaldeAccountListOperation<ChartProperties<TChartClass>>;
  create(account: WaldeAccountInput<ChartProperties<TChartClass>>): WaldeChartResolvable<WaldeAccountCreateResult<ChartProperties<TChartClass>>>;
  account(code: string): WaldeAccountOperations<TChartClass>;
}

/** The operations of a chart, `this.cloud().chart(Chart)`: reach a book. */
export interface WaldeChartOperations<TChartClass extends WaldeChartOfAccountsClass> {
  book(id: string): WaldeChartBookOperations<TChartClass>;
}
