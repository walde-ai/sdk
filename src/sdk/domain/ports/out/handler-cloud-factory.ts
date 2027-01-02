import type { WaldeStoreClass } from '@/sdk/domain/entities/store';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { WaldeChartOfAccountsClass } from '@/sdk/domain/entities/chart-of-accounts';
import type { WaldeChartOperations } from '@/sdk/domain/ports/in/chart-operations';
import type { WaldeLedgerClass } from '@/sdk/domain/entities/ledger';
import type { WaldeLedgerOperations } from '@/sdk/domain/ports/in/ledger-operations';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { WaldeStoreOperations, WaldeStoreTransactionFuture } from '@/sdk/domain/ports/in/store-operations';
import type { WaldeUserPoolOperations } from '@/sdk/domain/ports/in/user-pool-operations';
import type { WaldeFilesClass } from '@/sdk/domain/entities/files';
import type { WaldeFilesOperations } from '@/sdk/domain/ports/in/files-operations';
import type { WaldeFeedClass } from '@/sdk/domain/entities/feed';
import type { WaldeFeedOperations } from '@/sdk/domain/ports/in/feed-operations';
import type { CaseParams } from '@/sdk/domain/entities/case/case-address';
import type { WaldeCloudCaseOperations, WaldeCloudCasesOperations } from '@/sdk/domain/ports/in/cloud-case-operations';
import type { WaldeCloudStripeAccountOperations, WaldeStripeClass } from '@/sdk/domain/ports/in/cloud-stripe-operations';
import type { WaldeCloudStaffOperations } from '@/sdk/domain/ports/in/cloud-walde-staff-operations';
import type { WaldeCloudUsageOperations } from '@/sdk/domain/ports/in/cloud-usage-operations';
import type { WaldeCloudWhatsAppOperations, WhatsAppNumberParams } from '@/sdk/domain/ports/in/cloud-whatsapp-operations';

/**
 * Runtime handler client returned behind `WaldeApi.cloud()`.
 */
export interface IWaldeHandlerCloud {
  store<TStoreClass extends WaldeStoreClass>(storeClass: TStoreClass): WaldeStoreOperations<TStoreClass>;
  transaction(build: (tx: unknown) => unknown): WaldeStoreTransactionFuture;
  chart<TChartClass extends WaldeChartOfAccountsClass>(chartClass: TChartClass): WaldeChartOperations<TChartClass>;
  ledger<TLedgerClass extends WaldeLedgerClass>(ledgerClass: TLedgerClass): WaldeLedgerOperations;
  files<TFilesClass extends WaldeFilesClass>(filesClass: TFilesClass): WaldeFilesOperations;
  feed<TFeedClass extends WaldeFeedClass>(feedClass: TFeedClass, params?: unknown): WaldeFeedOperations<InstanceType<TFeedClass>>;
  cases(): WaldeCloudCasesOperations;
  case(address: CaseParams): WaldeCloudCaseOperations;
  whatsapp(params?: WhatsAppNumberParams): WaldeCloudWhatsAppOperations;
  stripe<TClient>(stripeClass: WaldeStripeClass<TClient>): TClient;
  stripeAccount(): WaldeCloudStripeAccountOperations;
  waldeStaff(): WaldeCloudStaffOperations;
  usage(): WaldeCloudUsageOperations;
  userPool<TPoolClass extends WaldeUserPoolClass>(
    poolClass: TPoolClass,
  ): WaldeUserPoolOperations<TPoolClass>;
}

/**
 * Output port that builds a runtime handler client bound to a validated
 * `WaldeGrantSet`. The node entry binds an implementation; browser bundles
 * leave it unbound so `this.cloud()` refuses cleanly in the browser.
 */
export interface IWaldeHandlerCloudFactory {
  /** `task` is absent for code that has the context of an invocation, which names the task. */
  create(grants: WaldeGrantSet, task?: string): IWaldeHandlerCloud;
}
