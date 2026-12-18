import type { WaldeStoreVersionClass, WaldeStoreVersionDocument } from './store-version';
import { assertWaldeStoreVersionChain } from './store-version';
import { WaldeChartGrant } from './grant/chart-grant';

/**
 * The static side of any chart class, typed widely: the constructor type
 * `this.cloud().chart(...)` and `WaldeChartOfAccounts.grant()` accept.
 */
export type WaldeChartOfAccountsClass = typeof WaldeChartOfAccounts;

/**
 * The `properties` setting of a chart: the `ANY` marker, or the list of
 * version classes `WaldeChartOfAccounts.versions(...)` builds, latest first.
 */
export type WaldeChartPropertiesSetting = typeof WaldeChartOfAccounts.ANY | readonly WaldeStoreVersionClass[];

type WaldeChartCurrentProperties<TSetting> = TSetting extends readonly [infer TCurrent, ...unknown[]]
  ? TCurrent extends WaldeStoreVersionClass
    ? WaldeStoreVersionDocument<TCurrent>
    : never
  : never;

/**
 * The properties type of a chart's accounts: the current version's document
 * type, or any JSON object while the chart declares no version.
 */
export type ChartProperties<TChartClass> = TChartClass extends { readonly properties: infer TSetting }
  ? [WaldeChartCurrentProperties<TSetting>] extends [never]
    ? Record<string, unknown>
    : WaldeChartCurrentProperties<TSetting>
  : never;

type PreviousElement<T extends readonly unknown[]> = [T[0], ...T];

/** The chain check of `WaldeChartOfAccounts.versions(...)`, as `WaldeStore.versions(...)` checks it. */
type WaldeChartVersionChain<T extends readonly WaldeStoreVersionClass[]> = {
  [K in keyof T]: K extends '0'
    ? T[K]
    : K extends `${number}`
      ? T[K] & {
          upgrade: (document: WaldeStoreVersionDocument<T[K]>) => WaldeStoreVersionDocument<PreviousElement<T>[K & keyof PreviousElement<T>]>;
        }
      : T[K];
};

/**
 * `WaldeChartOfAccounts`, the base class of every chart of accounts a
 * project declares.
 *
 * A chart is one file under `dev/cloud/src/charts` exporting one class that
 * extends this one, named as the PascalCase form of the file name. Its two
 * settings are static readonly members with safe defaults: an empty subclass
 * keeps termination protection and accepts any JSON object as an account's
 * properties. Accounts live in books inside the chart and are created at run
 * time through `this.cloud().chart(Chart).book(id)`.
 */
export class WaldeChartOfAccounts {
  static readonly TERMINATION_PROTECTION_ENABLED: true = true;
  static readonly TERMINATION_PROTECTION_DISABLED: false = false;

  /** The marker a chart's `properties` setting carries while it validates nothing. */
  static readonly ANY: unique symbol = Symbol('WaldeChartOfAccounts.ANY');

  /** The schema versions of every account's `properties`, latest first, or `ANY`. */
  static readonly properties: WaldeChartPropertiesSetting = WaldeChartOfAccounts.ANY;
  static readonly terminationProtection: boolean = WaldeChartOfAccounts.TERMINATION_PROTECTION_ENABLED;

  /**
   * Start a permission grant for this chart class. Chain `.read()`,
   * `.manage()` or both and place the result in a Cloud API handler's
   * `readonly permissions`.
   */
  static grant<TChartClass extends WaldeChartOfAccountsClass>(
    this: TChartClass,
  ): WaldeChartGrant<TChartClass, never> {
    return new WaldeChartGrant<TChartClass, never>(this, []);
  }

  /**
   * Hold the list of version classes of the accounts' properties, latest
   * first, for the `properties` setting. Checked like `WaldeStore.versions`.
   */
  static versions<T extends readonly WaldeStoreVersionClass[]>(
    ...classes: T & WaldeChartVersionChain<T>
  ): T {
    assertWaldeStoreVersionChain(classes);
    return Object.freeze([...classes]) as unknown as T;
  }
}
