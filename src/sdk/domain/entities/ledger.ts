import type { WaldeChartOfAccountsClass } from './chart-of-accounts';
import { WaldeLedgerGrant } from './grant/ledger-grant';

/**
 * The static side of any ledger class, typed widely: the constructor type
 * `this.cloud().ledger(...)` and `WaldeLedger.grant()` accept.
 */
export type WaldeLedgerClass = typeof WaldeLedger;

/**
 * `WaldeLedger`, the base class of every ledger a project declares: a
 * double-entry journal whose entries always balance, are never edited or
 * deleted, and post against the accounts of one chart of accounts.
 *
 * A ledger is one file under `dev/cloud/src/ledgers` exporting one class
 * that extends this one, named as the PascalCase form of the file name. It
 * names its chart with the required static `chart`, which cannot change once
 * the ledger exists, and keeps termination protection on unless it sets
 * `terminationProtection` to `WaldeLedger.TERMINATION_PROTECTION_DISABLED`.
 * Books are created at run time by their first post, through
 * `this.cloud().ledger(Ledger).book(id)`.
 */
export class WaldeLedger {
  static readonly TERMINATION_PROTECTION_ENABLED: true = true;
  static readonly TERMINATION_PROTECTION_DISABLED: false = false;

  /** The chart of accounts the ledger's books post against. Required. */
  static readonly chart: WaldeChartOfAccountsClass = undefined as unknown as WaldeChartOfAccountsClass;
  static readonly terminationProtection: boolean = WaldeLedger.TERMINATION_PROTECTION_ENABLED;

  /**
   * Start a permission grant for this ledger class. Chain `.read()`,
   * `.post()` or both and place the result in a Cloud API handler's
   * `readonly permissions`. A `post` grant includes the checks on the
   * ledger's chart, so a handler that only posts needs no chart grant.
   */
  static grant<TLedgerClass extends WaldeLedgerClass>(
    this: TLedgerClass,
  ): WaldeLedgerGrant<TLedgerClass, never> {
    return new WaldeLedgerGrant<TLedgerClass, never>(this, []);
  }
}
