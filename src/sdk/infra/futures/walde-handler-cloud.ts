import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { WaldeStoreClass } from '@/sdk/domain/entities/store';
import { StoreDefinitionReader } from '@/sdk/domain/entities/store-definition-reader';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import { UserPoolDefinitionReader } from '@/sdk/domain/entities/user-pool-definition-reader';
import type { WaldeUserPoolOperations } from '@/sdk/domain/ports/in/user-pool-operations';
import type { IWaldeHandlerCloud } from '@/sdk/domain/ports/out/handler-cloud-factory';
import type { IStoreEngineFactory } from '@/sdk/domain/ports/out/store-engine';
import type { IUserPoolAdminEngineFactory } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import { StoreFuture } from './store-future';
import { ChartFuture } from './chart-future';
import type { WaldeChartOfAccountsClass } from '@/sdk/domain/entities/chart-of-accounts';
import { ChartDefinitionReader } from '@/sdk/domain/entities/chart-definition-reader';
import type { WaldeChartOperations } from '@/sdk/domain/ports/in/chart-operations';
import { StoreTransactionFuture } from './store-transaction-future';
import type { WaldeLedgerClass } from '@/sdk/domain/entities/ledger';
import { LedgerDefinitionReader } from '@/sdk/domain/entities/ledger-definition-reader';
import type { WaldeLedgerOperations } from '@/sdk/domain/ports/in/ledger-operations';
import { LedgerFuture } from './ledger-future';
import { LedgerInteractorBackend } from './ledger-interactor-backend';
import type { StoreTransactionBuilder } from './store-transaction-future';
import { UserPoolFuture } from './user-pool-future';

/**
 * Runtime client behind `WaldeApi.cloud()`, bound to one handler's validated
 * `WaldeGrantSet` and the active store and user-pool admin engine factories.
 */
export class WaldeHandlerCloud implements IWaldeHandlerCloud {
  constructor(
    private readonly grants: WaldeGrantSet,
    private readonly storeEngineFactoryResolver: () => IStoreEngineFactory,
    private readonly userPoolAdminEngineFactoryResolver: () => IUserPoolAdminEngineFactory,
  ) {}

  store<TStoreClass extends WaldeStoreClass>(storeClass: TStoreClass): StoreFuture<TStoreClass> {
    const definition = new StoreDefinitionReader().fromClass(storeClass);
    return new StoreFuture<TStoreClass>({
      definition,
      engineFactory: this.storeEngineFactoryResolver,
      grants: this.grants,
    });
  }

  /**
   * Build a transaction across stores and documents: the callback returns
   * the operations, and the future commits every one or none.
   */
  transaction(build: (tx: StoreTransactionBuilder) => unknown): StoreTransactionFuture {
    return new StoreTransactionFuture({ grants: this.grants, engineFactory: this.storeEngineFactoryResolver, build });
  }

  /** Reach a chart of accounts: its books and their accounts. */
  chart<TChartClass extends WaldeChartOfAccountsClass>(chartClass: TChartClass): WaldeChartOperations<TChartClass> {
    const definition = new ChartDefinitionReader().fromClass(chartClass);
    return new ChartFuture({ engineFactory: this.storeEngineFactoryResolver, grants: this.grants }, definition) as unknown as WaldeChartOperations<TChartClass>;
  }

  /** Reach a ledger: its books, their entries, balances and lines. */
  ledger<TLedgerClass extends WaldeLedgerClass>(ledgerClass: TLedgerClass): WaldeLedgerOperations {
    const definition = new LedgerDefinitionReader().fromClass(ledgerClass);
    return new LedgerFuture(new LedgerInteractorBackend({ engineFactory: this.storeEngineFactoryResolver, grants: this.grants }, definition)) as unknown as WaldeLedgerOperations;
  }

  userPool<TPoolClass extends WaldeUserPoolClass>(
    poolClass: TPoolClass,
  ): WaldeUserPoolOperations<TPoolClass> {
    const definition = new UserPoolDefinitionReader().fromClass(poolClass);
    return new UserPoolFuture<TPoolClass>({
      definition,
      engineFactory: this.userPoolAdminEngineFactoryResolver,
      grants: this.grants,
    }) as unknown as WaldeUserPoolOperations<TPoolClass>;
  }
}
