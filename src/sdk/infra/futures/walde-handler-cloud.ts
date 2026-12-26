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
import type { WaldeFilesClass } from '@/sdk/domain/entities/files';
import { FilesDefinitionReader } from '@/sdk/domain/entities/files-definition-reader';
import type { WaldeFilesOperations } from '@/sdk/domain/ports/in/files-operations';
import type { IFilesEngineFactory } from '@/sdk/domain/ports/out/files-engine';
import type { IFilesTargetSigner } from '@/sdk/domain/ports/out/files-target-signer';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import { FilesFuture } from './files-future';
import type { WaldeFeedClass } from '@/sdk/domain/entities/feed';
import { FeedDefinitionReader } from '@/sdk/domain/entities/feed-definition-reader';
import type { WaldeFeedOperations } from '@/sdk/domain/ports/in/feed-operations';
import type { IFeedPublisherFactory } from '@/sdk/domain/ports/out/feed-publisher';
import { CloudFeedFuture } from './cloud-feed-future';
import { type CaseParams, caseSegmentOf } from '@/sdk/domain/entities/case/case-address';
import { RunCloudCaseOperation } from '@/sdk/domain/interactors/cases/run-cloud-case-operation';
import type { WaldeCloudCaseOperations, WaldeCloudCasesOperations } from '@/sdk/domain/ports/in/cloud-case-operations';
import type { ITaskCaseRepositoryFactory, TaskCaseInvocation } from '@/sdk/domain/ports/out/task-case-repository';
import { CloudCaseFuture } from './cloud-case-future';
import { CloudCasesFuture } from './cloud-cases-future';

/**
 * What `this.cloud()` is bound to: the handler's validated grants and the
 * resolvers of the active engines, the file store signer, and the logger
 * of the invocation in progress. Each resolver is read when an operation
 * resolves, so engines `walde dev` installs later are honoured.
 */
export interface WaldeHandlerCloudParams {
  readonly grants: WaldeGrantSet;
  readonly storeEngineFactory: () => IStoreEngineFactory;
  readonly userPoolAdminEngineFactory: () => IUserPoolAdminEngineFactory;
  readonly filesEngineFactory: () => IFilesEngineFactory;
  readonly filesTargetSigner: () => IFilesTargetSigner;
  readonly feedPublisherFactory: () => IFeedPublisherFactory;
  readonly taskCaseRepositoryFactory: () => ITaskCaseRepositoryFactory;
  /** The invocation that calls the case API. It throws outside one. */
  readonly caseInvocation: () => TaskCaseInvocation;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly logger: () => ITaskLogger;
}

/**
 * Runtime client behind `WaldeApi.cloud()`, bound to one handler's validated
 * `WaldeGrantSet` and the active store, user-pool admin and file store
 * engine factories.
 */
export class WaldeHandlerCloud implements IWaldeHandlerCloud {
  private readonly grants: WaldeGrantSet;
  private readonly storeEngineFactoryResolver: () => IStoreEngineFactory;
  private readonly userPoolAdminEngineFactoryResolver: () => IUserPoolAdminEngineFactory;

  constructor(private readonly params: WaldeHandlerCloudParams) {
    this.grants = params.grants;
    this.storeEngineFactoryResolver = params.storeEngineFactory;
    this.userPoolAdminEngineFactoryResolver = params.userPoolAdminEngineFactory;
  }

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

  /** Reach a file store: store, read, list and delete its files, and mint download targets. */
  files<TFilesClass extends WaldeFilesClass>(filesClass: TFilesClass): WaldeFilesOperations {
    const definition = new FilesDefinitionReader().fromClass(filesClass);
    return new FilesFuture({
      engineFactory: this.params.filesEngineFactory,
      signer: this.params.filesTargetSigner,
      logger: this.params.logger,
      grants: this.grants,
    }, definition);
  }

  /** Reach one stream of a feed, to publish to the browsers that listen to it. */
  feed<TFeedClass extends WaldeFeedClass>(feedClass: TFeedClass, params?: unknown): WaldeFeedOperations<InstanceType<TFeedClass>> {
    const definition = new FeedDefinitionReader().fromClass(feedClass);
    return new CloudFeedFuture({
      publisherFactory: this.params.feedPublisherFactory,
      logger: this.params.logger,
      grants: this.grants,
      now: this.params.now,
      newId: this.params.newId,
    }, { definition, params });
  }

  /** Reach the cases of the site: list them, and start runs of workflows. */
  cases(): WaldeCloudCasesOperations {
    return new CloudCasesFuture(this.caseOperations());
  }

  /** Reach one case, by its number or its id. An address that names none throws here. */
  case(address: CaseParams): WaldeCloudCaseOperations {
    return new CloudCaseFuture({ operations: this.caseOperations(), address: caseSegmentOf(address) });
  }

  private caseOperations(): RunCloudCaseOperation {
    const { taskCaseRepositoryFactory, caseInvocation } = this.params;
    return new RunCloudCaseOperation({ grants: this.grants, repositories: taskCaseRepositoryFactory, invocation: caseInvocation });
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
