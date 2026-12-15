import type { WaldeStoreClass } from '@/sdk/domain/entities/store';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { WaldeStoreOperations } from '@/sdk/domain/ports/in/store-operations';
import type { WaldeUserPoolOperations } from '@/sdk/domain/ports/in/user-pool-operations';

/**
 * Runtime handler client returned behind `WaldeApi.cloud()`.
 */
export interface IWaldeHandlerCloud {
  store<TStoreClass extends WaldeStoreClass>(storeClass: TStoreClass): WaldeStoreOperations<TStoreClass>;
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
  create(grants: WaldeGrantSet): IWaldeHandlerCloud;
}
