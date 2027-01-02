import type { ISiteAgentsRepository } from '@/sdk/domain/ports/out/site-agents-repository';
import type { ISiteFeedsRepository } from '@/sdk/domain/ports/out/site-feeds-repository';
import type { SiteFilesRepository } from '@/sdk/domain/ports/out/site-files-repository';
import type { SiteWorkflowsRepository } from '@/sdk/domain/ports/out/site-workflows-repository';
import { SiteAgentsFuture } from './site-agents-future';
import { SiteFeedsFuture } from './site-feeds-future';
import { SiteFilesFuture } from './site-files-future';
import { SiteCaseFuture } from './site-case-future';
import type { CaseChainDependencies } from './site-case-future';
import { SiteCasesFuture } from './site-cases-future';
import { SiteWorkflowFuture } from './site-workflow-future';
import { SiteWorkflowsFuture } from './site-workflows-future';
import { caseAddressOf } from '@/sdk/domain/entities/case/case-address';
import type { CaseParams } from '@/sdk/domain/entities/case/case-address';
import { Future, Result, ok, err } from '@/std';
import { Site, SiteState } from '@/sdk/domain/entities';
import { type Locale } from '@/sdk/domain/entities/locale-catalogue';
import { fromSiteDto, type SiteDto } from '@/sdk/domain/entities/site-dto';
import { SiteRepository, CertificateAssociationsResult } from '@/sdk/domain/ports/out/site-repository';
import { AddCustomDomainToSite } from '@/sdk/domain/interactors/add-custom-domain';
import { AssociateSiteCertificates } from '@/sdk/domain/interactors/associate-site-certificates';
import { SetSiteDefaultLocale } from '@/sdk/domain/interactors/set-site-default-locale';
import { FutureMediator } from '@/sdk/domain/ports/out/future-mediator';
import { MediableFuture } from '@/sdk/domain/ports/in/mediable-future';
import { CommandDescriptor } from '@/sdk/domain/entities/command-descriptor';
import { consultMediator } from './consult-mediator';
import { deserializeResult } from '@/sdk/domain/entities/serialized-result';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { StoreAdminRepository } from '@/sdk/domain/ports/out/store-admin-repository';
import type { SiteEnvironmentRepository } from '@/sdk/domain/ports/out/site-environment-repository';
import type { CloudApiDeploysRepository } from '@/sdk/domain/ports/out/cloud-api-deploys-repository';
import { SiteDeploysFuture } from './site-deploys-future';
import { SiteDeployFuture } from './site-deploy-future';
import { SiteStoresFuture } from './site-stores-future';
import { SiteChartFuture, SiteChartsFuture, siteChartFuture } from './site-charts-future';
import type { ChartAdminRepository } from '@/sdk/domain/ports/out/chart-admin-repository';
import type { LedgerAdminRepository } from '@/sdk/domain/ports/out/ledger-admin-repository';
import { SiteLedgerFuture, SiteLedgersFuture, siteLedgerFuture } from './site-ledgers-future';
import { SiteEnvironmentFuture } from './site-environment-future';
import { SiteTaskErrorsFuture } from './site-task-errors-future';
import type { SiteTaskErrorRepository } from '@/sdk/domain/ports/out/site-task-error-repository';

const DEFAULT_READY_TIMEOUT_MS = 10 * 60 * 1000;
const INITIAL_POLL_INTERVAL_MS = 500;
const MAX_POLL_INTERVAL_MS = 5000;

type SiteOperation = 'get' | 'ready' | 'addCustomDomain' | 'associateCertificates' | 'setDefaultLocale';

/**
 * The value a resolving BrowserSiteFuture can settle with: every operation
 * yields the `Site`, except associate-certificates, which yields the site
 * plus the per-domain certificate associations.
 */
type BrowserSiteFutureValue = Site | CertificateAssociationsResult;

export class BrowserSiteFuture<T extends BrowserSiteFutureValue = Site> extends Future<T, never> implements MediableFuture {
  private operation: SiteOperation | null = null;
  private readonly sitesRepo: SiteRepository;
  private readonly siteId: string;
  private readonly mediator?: FutureMediator;
  private readonly storeAdminRepo?: StoreAdminRepository;
  private readonly chartAdminRepo?: ChartAdminRepository;
  private readonly ledgerAdminRepo?: LedgerAdminRepository;
  private readonly siteFilesRepo?: SiteFilesRepository;
  private readonly siteFeedsRepo?: ISiteFeedsRepository;
  private readonly siteAgentsRepo?: ISiteAgentsRepository;
  private readonly caseChain?: CaseChainDependencies;
  private readonly siteWorkflowsRepo?: SiteWorkflowsRepository;
  private readonly siteEnvironmentRepo?: SiteEnvironmentRepository;
  private readonly cloudApiDeploysRepo?: CloudApiDeploysRepository;
  private readonly siteTaskErrorRepo?: SiteTaskErrorRepository;
  private domain?: string;
  private locale?: Locale;
  private readyTimeoutMs: number = DEFAULT_READY_TIMEOUT_MS;

  constructor(
    sitesRepo: SiteRepository,
    siteId: string,
    mediator?: FutureMediator,
    storeAdminRepo?: StoreAdminRepository,
    siteEnvironmentRepo?: SiteEnvironmentRepository,
    siteTaskErrorRepo?: SiteTaskErrorRepository,
    cloudApiDeploysRepo?: CloudApiDeploysRepository,
    chartAdminRepo?: ChartAdminRepository,
    ledgerAdminRepo?: LedgerAdminRepository,
    siteFilesRepo?: SiteFilesRepository,
    siteFeedsRepo?: ISiteFeedsRepository,
    siteAgentsRepo?: ISiteAgentsRepository,
    caseChain?: CaseChainDependencies,
    siteWorkflowsRepo?: SiteWorkflowsRepository,
  ) {
    super({ parent: undefined as never });
    this.sitesRepo = sitesRepo;
    this.siteId = siteId;
    this.mediator = mediator;
    this.storeAdminRepo = storeAdminRepo;
    this.chartAdminRepo = chartAdminRepo;
    this.ledgerAdminRepo = ledgerAdminRepo;
    this.siteFilesRepo = siteFilesRepo;
    this.siteFeedsRepo = siteFeedsRepo;
    this.siteAgentsRepo = siteAgentsRepo;
    this.caseChain = caseChain;
    this.siteWorkflowsRepo = siteWorkflowsRepo;
    this.siteEnvironmentRepo = siteEnvironmentRepo;
    this.cloudApiDeploysRepo = cloudApiDeploysRepo;
    this.siteTaskErrorRepo = siteTaskErrorRepo;
  }

  /**
   * The site's store browser chain. Deliberately not mediable: store
   * documents change outside the hub (handlers, CLI, SDK) and must never be
   * served stale from the service worker cache.
   */
  stores(): SiteStoresFuture {
    if (!this.storeAdminRepo) {
      throw new WaldeConfigurationError('StoreAdminRepository not configured on BrowserSiteFuture');
    }
    return new SiteStoresFuture({
      storeAdminRepo: this.storeAdminRepo,
      siteId: this.siteId,
    });
  }

  /** The site's charts of accounts. Never mediated: accounts change outside the hub. */
  charts(): SiteChartsFuture {
    return new SiteChartsFuture(this.requireChartAdminRepo(), this.siteId);
  }

  /** One chart of accounts of the site: `.book({ id })` reaches its accounts. Never mediated. */
  chart(params: { name: string }): SiteChartFuture {
    return siteChartFuture(this.requireChartAdminRepo(), this.siteId, params);
  }

  /** The site's ledgers: `.list()`. Never mediated. */
  ledgers(): SiteLedgersFuture {
    return new SiteLedgersFuture(this.requireLedgerAdminRepo(), this.siteId);
  }

  /** One ledger of the site: `.book({ id })` reaches its entries and balances. Never mediated. */
  ledger(params: { name: string }): SiteLedgerFuture {
    return siteLedgerFuture(this.requireLedgerAdminRepo(), this.siteId, params);
  }

  private requireLedgerAdminRepo(): LedgerAdminRepository {
    if (!this.ledgerAdminRepo) {
      throw new WaldeConfigurationError('LedgerAdminRepository not configured on BrowserSiteFuture');
    }
    return this.ledgerAdminRepo;
  }

  /**
   * The site's file stores: `.list()`, and `.store({ name })` to list, read,
   * download a target for, and delete its files. A put from disk and a
   * download to a path answer the not-supported sentence here. Never mediated.
   */
  files(): SiteFilesFuture {
    if (!this.siteFilesRepo) {
      throw new WaldeConfigurationError('SiteFilesRepository not configured on BrowserSiteFuture');
    }
    return new SiteFilesFuture({ repository: this.siteFilesRepo, transfer: null, siteId: this.siteId });
  }

  /** The site's feeds: `.list()`. Never mediated: a push changes them outside the hub. */
  feeds(): SiteFeedsFuture {
    if (!this.siteFeedsRepo) {
      throw new WaldeConfigurationError('ISiteFeedsRepository not configured on BrowserSiteFuture');
    }
    return new SiteFeedsFuture(this.siteFeedsRepo, this.siteId);
  }

  /** The agents of the site that people can talk with: `.list()`. Never mediated: a push changes them outside the hub. */
  agents(): SiteAgentsFuture {
    if (!this.siteAgentsRepo) {
      throw new WaldeConfigurationError('ISiteAgentsRepository not configured on BrowserSiteFuture');
    }
    return new SiteAgentsFuture(this.siteAgentsRepo, this.siteId);
  }

  /** The site's cases: `.list()`, `.categories()`, `.people()` and `.workflows()`. Never mediated: other people change them. */
  cases(): SiteCasesFuture {
    return new SiteCasesFuture(this.requireCaseChain().repository, this.siteId);
  }

  /** One case of the site, by the number people use or by its id. A file is attached here as a blob. Never mediated. */
  case(params: CaseParams): SiteCaseFuture {
    return new SiteCaseFuture({ ...this.requireCaseChain(), address: caseAddressOf(this.siteId, params) });
  }

  /** The workflows of the site: `.list()`, and `.run({ executionId })` for one of their runs. Never mediated: pushes and runs change them. */
  workflows(): SiteWorkflowsFuture {
    return new SiteWorkflowsFuture(this.requireSiteWorkflowsRepo(), this.siteId);
  }

  /** One workflow of the site: its figures, versions, definitions and runs. Never mediated. */
  workflow({ name }: { readonly name: string }): SiteWorkflowFuture {
    return new SiteWorkflowFuture(this.requireSiteWorkflowsRepo(), { siteId: this.siteId, workflow: name });
  }

  private requireSiteWorkflowsRepo(): SiteWorkflowsRepository {
    if (!this.siteWorkflowsRepo) {
      throw new WaldeConfigurationError('SiteWorkflowsRepository not configured on BrowserSiteFuture');
    }
    return this.siteWorkflowsRepo;
  }

  private requireCaseChain(): CaseChainDependencies {
    if (!this.caseChain) {
      throw new WaldeConfigurationError('CaseChainDependencies not configured on BrowserSiteFuture');
    }
    return this.caseChain;
  }

  private requireChartAdminRepo(): ChartAdminRepository {
    if (!this.chartAdminRepo) {
      throw new WaldeConfigurationError('ChartAdminRepository not configured on BrowserSiteFuture');
    }
    return this.chartAdminRepo;
  }

  /**
   * The site's environment variables and secrets chain. Never mediated:
   * propagation is live state.
   */
  environment(): SiteEnvironmentFuture {
    if (!this.siteEnvironmentRepo) {
      throw new WaldeConfigurationError('SiteEnvironmentRepository not configured on BrowserSiteFuture');
    }
    return new SiteEnvironmentFuture({
      siteEnvironmentRepo: this.siteEnvironmentRepo,
      siteId: this.siteId,
    });
  }

  /**
   * The site's recent cloud code deploys. Never mediated: deploy state is live.
   */
  deploys(): SiteDeploysFuture {
    return new SiteDeploysFuture({ cloudApiDeploysRepo: this.requireDeploysRepo(), siteId: this.siteId });
  }

  /**
   * One cloud code deploy of the site. Never mediated: deploy state is live.
   */
  deploy(params: { deployId: string }): SiteDeployFuture {
    return new SiteDeployFuture({ cloudApiDeploysRepo: this.requireDeploysRepo(), siteId: this.siteId, deployId: params.deployId });
  }

  private requireDeploysRepo(): CloudApiDeploysRepository {
    if (!this.cloudApiDeploysRepo) {
      throw new WaldeConfigurationError('CloudApiDeploysRepository not configured on BrowserSiteFuture');
    }
    return this.cloudApiDeploysRepo;
  }

  /**
   * The site's cloud-code task error lookup. Never mediated: a failure can
   * be logged at any moment, so a cached miss would hide it.
   */
  taskErrors(): SiteTaskErrorsFuture {
    if (!this.siteTaskErrorRepo) {
      throw new WaldeConfigurationError('SiteTaskErrorRepository not configured on BrowserSiteFuture');
    }
    return new SiteTaskErrorsFuture({
      siteTaskErrorRepo: this.siteTaskErrorRepo,
      siteId: this.siteId,
    });
  }

  /**
   * The mediable `sites.get` descriptor. Only the `get` operation consults
   * the mediator: `ready` is a poll and the domain operations are
   * mutations, and reads-only mediation continues to hold.
   */
  dehydrate(): CommandDescriptor {
    return { op: 'sites.get', params: { siteId: this.siteId } };
  }

  get(): BrowserSiteFuture {
    const future = new BrowserSiteFuture(this.sitesRepo, this.siteId, this.mediator);
    future.operation = 'get';
    return future;
  }

  addCustomDomain(domain: string): BrowserSiteFuture {
    const future = new BrowserSiteFuture(this.sitesRepo, this.siteId);
    future.operation = 'addCustomDomain';
    future.domain = domain;
    return future;
  }

  associateCertificates(): BrowserSiteFuture<CertificateAssociationsResult> {
    const future = new BrowserSiteFuture<CertificateAssociationsResult>(this.sitesRepo, this.siteId);
    future.operation = 'associateCertificates';
    return future;
  }

  /**
   * Declares the site's primary language without running provisioning —
   * the browser twin of the node `SiteFuture` operation, for the hub's
   * Settings › Language page. Resolves to the updated site.
   */
  setDefaultLocale(locale: Locale): BrowserSiteFuture {
    const future = new BrowserSiteFuture(this.sitesRepo, this.siteId);
    future.operation = 'setDefaultLocale';
    future.locale = locale;
    return future;
  }

  ready(params?: { timeoutMs?: number }): BrowserSiteFuture {
    const future = new BrowserSiteFuture(this.sitesRepo, this.siteId);
    future.operation = 'ready';
    future.readyTimeoutMs = params?.timeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
    return future;
  }

  async resolve(): Promise<Result<T, string>> {
    return (await this.resolveUntyped()) as Result<T, string>;
  }

  private async resolveUntyped(): Promise<Result<BrowserSiteFutureValue, string>> {
    if (!this.operation) {
      return err('No operation specified');
    }

    if (this.operation === 'get') {
      const mediated = await consultMediator(this.mediator, this.dehydrate());
      if (mediated !== null) {
        // The command's wire value is the SiteDto (the url option encoded
        // as a plain union); decode it back into a real Site with real
        // Option fields so callers keep working with entities.
        const decoded = deserializeResult<SiteDto>(mediated);
        if (decoded.isErr()) {
          return err(decoded.error);
        }
        return ok(fromSiteDto(decoded.value));
      }
      try {
        const result = await this.sitesRepo.get(this.siteId);
        return ok(result);
      } catch (e: unknown) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }

    if (this.operation === 'addCustomDomain') {
      if (!this.domain) {
        return err('Domain required for addCustomDomain operation');
      }
      return await new AddCustomDomainToSite(this.sitesRepo).execute(this.siteId, this.domain);
    }

    if (this.operation === 'associateCertificates') {
      return await new AssociateSiteCertificates(this.sitesRepo).execute(this.siteId);
    }

    if (this.operation === 'setDefaultLocale') {
      if (!this.locale) {
        return err('Locale required for setDefaultLocale operation');
      }
      return await new SetSiteDefaultLocale(this.sitesRepo).execute(this.siteId, this.locale);
    }

    if (this.operation === 'ready') {
      return await this.pollUntilReady(this.siteId, this.readyTimeoutMs);
    }

    const _: never = this.operation;
    throw new WaldeConfigurationError(`Unsupported site operation in browser: ${_ as string}`);
  }

  private async pollUntilReady(siteId: string, timeoutMs: number): Promise<Result<Site, string>> {
    const startTime = Date.now();
    let intervalMs = INITIAL_POLL_INTERVAL_MS;

    while (true) {
      const elapsed = Date.now() - startTime;
      if (elapsed >= timeoutMs) {
        return err('Timed out waiting for site to become ready');
      }

      try {
        const site = await this.sitesRepo.get(siteId);
        if (site.state === SiteState.UPDATED) {
          return ok(site);
        }
        if (site.state === 'ERROR') {
          return err('Site provisioning failed with ERROR state');
        }
      } catch {
        // transient errors during polling are ignored
      }

      await new Promise((resolve) => setTimeout(resolve, intervalMs));
      intervalMs = Math.min(intervalMs * 2, MAX_POLL_INTERVAL_MS);
    }
  }
}
