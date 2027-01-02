import { SiteAgentsFuture } from './site-agents-future';
import { SiteFeedsFuture } from './site-feeds-future';
import { SiteCaseFuture } from './site-case-future';
import { SiteCasesFuture } from './site-cases-future';
import { SiteWorkflowsFuture } from './site-workflows-future';
import { SiteWorkflowFuture } from './site-workflow-future';
import { caseAddressOf } from '@/sdk/domain/entities/case/case-address';
import type { CaseParams } from '@/sdk/domain/entities/case/case-address';
import { SiteFilesFuture } from './site-files-future';
import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { Site, SiteState } from '@/sdk/domain/entities';
import { type Locale } from '@/sdk/domain/entities/locale-catalogue';
import { CreateSite } from '@/sdk/domain/interactors/create-site';
import { DeleteSite } from '@/sdk/domain/interactors/delete-site';
import { AddCustomDomainToSite } from '@/sdk/domain/interactors/add-custom-domain';
import { AssociateSiteCertificates } from '@/sdk/domain/interactors/associate-site-certificates';
import { SetSiteDefaultLocale } from '@/sdk/domain/interactors/set-site-default-locale';
import { SiteRepository, CertificateAssociationsResult } from '@/sdk/domain/ports/out/site-repository';
import { ContentsFuture } from './contents-future';
import { ContentFuture, CustomContentParams, DEFAULT_CONTENT_LOCALE, INLINE_CONTENT_FORMAT_ID } from './content-future';
import { ContentIterator } from './content-iterator';
import type { FirstDeployUi } from '@/sdk/domain/interactors/ui/upload-ui-from-folder';
import { UiFuture } from './ui-future';
import { AssetFuture } from './asset-future';
import { AssetManifestFuture } from './asset-manifest-future';
import { SiteAssetManifestReader } from '@/sdk/infra/adapters/site-asset-manifest-reader';
import { SiteRecordOriginSource } from '@/sdk/infra/adapters/site-record-origin-source';
import { globalFetch } from '@/sdk/infra/adapters/http-request-handler';
import { AssetManifestDtoMapper } from '@/sdk/infra/mappers/dto/asset-manifest-dto-mapper';
import { AssetUploadFolderFuture } from './asset-upload-folder-future';
import { CacheInvalidationFuture } from './cache-invalidation-future';
import { WaldeConfigurationError, WaldeValidationError } from '@/sdk/domain/errors';
import { SiteCloudFuture } from './site-cloud-future';
import { SiteStoresFuture } from './site-stores-future';
import { SiteChartFuture, SiteChartsFuture, siteChartFuture } from './site-charts-future';
import { SiteLedgerFuture, SiteLedgersFuture, siteLedgerFuture } from './site-ledgers-future';
import { SiteTaskErrorsFuture } from './site-task-errors-future';
import { SiteUserPoolsFuture } from './site-user-pools-future';
import { SiteUserPoolFuture } from './site-user-pool-future';
import { SiteEnvironmentFuture } from './site-environment-future';
import { SiteDeploysFuture } from './site-deploys-future';
import { SiteDeployFuture } from './site-deploy-future';

const INITIAL_POLL_INTERVAL_MS = 1000;
const MAX_POLL_INTERVAL_MS = 180 * 1000;

/**
 * The value a resolving SiteFuture can settle with: every operation yields
 * the `Site`, except associate-certificates, which yields the site plus the
 * per-domain certificate associations.
 */
type SiteFutureValue = Site | CertificateAssociationsResult;

export class SiteFuture<T extends SiteFutureValue = Site> extends Future<T, WaldeAdmin> {
  private operation: 'create' | 'associateCertificates' | 'addCustomDomain' | 'setDefaultLocale' | 'ready' | 'delete' | 'get' | null = null;
  private name?: string;
  private region?: string;
  private defaultLocale?: Locale;
  private siteId?: string;
  private domain?: string;
  private locale?: Locale;
  private sitesRepo: SiteRepository;
  private readyTimeoutMs?: number;
  private readyTargetState: SiteState = SiteState.UPDATED;

  constructor({ parent, sitesRepo, siteId }: { parent: WaldeAdmin; sitesRepo: SiteRepository; siteId?: string }) {
    super({ parent });
    this.sitesRepo = sitesRepo;
    this.siteId = siteId;
  }

  setCreateOperation(name: string, region: string, defaultLocale?: Locale): void {
    this.operation = 'create';
    this.name = name;
    this.region = region;
    this.defaultLocale = defaultLocale;
  }

  associateCertificates(): SiteFuture<CertificateAssociationsResult> {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for certificate association');
    }
    const future = new SiteFuture<CertificateAssociationsResult>({ parent: this.parent, sitesRepo: this.sitesRepo });
    future.operation = 'associateCertificates';
    future.siteId = this.siteId;
    return future;
  }

  addCustomDomain(domain: string): SiteFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for adding custom domain');
    }
    const future = new SiteFuture({ parent: this.parent, sitesRepo: this.sitesRepo });
    future.operation = 'addCustomDomain';
    future.siteId = this.siteId;
    future.domain = domain;
    return future;
  }

  /**
   * Declares the site's primary language without running provisioning.
   * Resolves to the updated site; the server refuses unless the site is
   * `UPDATED`, and the language can only be changed, never cleared.
   */
  setDefaultLocale(locale: Locale): SiteFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for setting the default locale');
    }
    const future = new SiteFuture({ parent: this.parent, sitesRepo: this.sitesRepo });
    future.operation = 'setDefaultLocale';
    future.siteId = this.siteId;
    future.locale = locale;
    return future;
  }

  delete(): SiteFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for delete operation');
    }
    const future = new SiteFuture({ parent: this.parent, sitesRepo: this.sitesRepo });
    future.operation = 'delete';
    future.siteId = this.siteId;
    return future;
  }

  get(): SiteFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for get operation');
    }
    const future = new SiteFuture({ parent: this.parent, sitesRepo: this.sitesRepo });
    future.operation = 'get';
    future.siteId = this.siteId;
    return future;
  }

  /**
   * Returns a future that polls GET /v1/sites/{id} with exponential backoff
   * until the site transitions out of a pending state (UPDATE_REQUESTED or
   * DELETE_REQUESTED).
   *
   * Resolves successfully when state becomes UPDATED or DELETED.
   * Returns an error if state becomes ERROR or if the timeout is reached.
   *
   * @param params.timeoutMs - Maximum polling duration in milliseconds.
   */
  ready(params: { timeoutMs: number }): SiteFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for ready operation');
    }
    const future = new SiteFuture({ parent: this.parent, sitesRepo: this.sitesRepo });
    future.operation = 'ready';
    future.siteId = this.siteId;
    future.readyTimeoutMs = params.timeoutMs;
    future.readyTargetState = this.operation === 'delete' ? SiteState.DELETED : SiteState.UPDATED;
    return future;
  }

  contents(): ContentsFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for content operations');
    }
    return new ContentsFuture({ parent: this.parent, siteId: this.siteId });
  }

  content(params: { id: string }): ContentFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for content operations');
    }
    return new ContentFuture({ parent: this.parent, siteId: this.siteId, contentId: params.id });
  }

  setContentFromFile(params: { path: string; locale?: Locale }): ContentFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for content operations');
    }
    return new ContentFuture({ parent: this.parent, siteId: this.siteId, filePath: params.path, locale: params.locale });
  }

  /**
   * The inline content publish — the sibling of `setContentFromFile`: the
   * format fixed to `native:post:v01`, the state fixed to published, the
   * locale defaulting to `en-us` when omitted, and a repeated key
   * superseding the previous content (the setter resolves the existing
   * content id by key before publishing).
   */
  setContent(params: { key: string; name: string; metadata: Record<string, string | number | boolean>; body: string; locale?: Locale }): ContentFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for content operations');
    }
    return new ContentFuture({
      parent: this.parent,
      siteId: this.siteId,
      inline: { key: params.key, name: params.name, metadata: params.metadata, body: params.body, locale: params.locale },
    });
  }

  /**
   * The custom-format publish — the typed sibling of `setContent`: a custom
   * format id, typed field values keyed by field name, and the locale of the
   * published version, with a repeated key superseding the previous content
   * by the same rule. The native format is refused locally and pointed at
   * `setContent`, which owns that contract.
   */
  setCustomContent(params: CustomContentParams): ContentFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for content operations');
    }
    if (params.formatId === INLINE_CONTENT_FORMAT_ID) {
      throw new WaldeValidationError(`'${INLINE_CONTENT_FORMAT_ID}' is the native post format: publish it with setContent, which authors its body and metadata`);
    }
    return new ContentFuture({
      parent: this.parent,
      siteId: this.siteId,
      custom: { formatId: params.formatId, key: params.key, name: params.name, locale: params.locale, fields: params.fields },
    });
  }

  uploadContentsFromFolder(params: { path: string; locale?: Locale; onProgress?: (current: number, total: number, filePath: string, success: boolean, error?: Error) => void }): ContentIterator {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for content operations');
    }
    return new ContentIterator({
      parent: this.parent,
      siteId: this.siteId,
      folderPath: params.path,
      locale: params.locale ?? DEFAULT_CONTENT_LOCALE,
      onProgress: params.onProgress || (() => {}),
    });
  }

  /**
   * Publish a built UI folder. With `firstDeploy`, which only a project's
   * first deploy passes, it is published over the platform's placeholder page
   * alone, and errs with a `WaldeNewerContentKeptError` when the site shows
   * another page. When files could not be uploaded it errs with a
   * `WaldeUploadError` that names them, with or without `onProgress`; no page
   * is replaced before every other file arrived.
   *
   * Everything in the folder is published but for dot names other than
   * `.well-known`, and `node_modules` beside a `package.json`; `onLeftOut`
   * hears of those. A folder without a file to publish errs.
   *
   * A link is published when no such name is on the way to its target, and is
   * left out otherwise. The target may lie anywhere below `workspaceRoot`, the
   * folder of the project that the UI belongs to; without `workspaceRoot`,
   * only in the built folder itself.
   */
  uploadUiFromFolder(params: {
    path: string;
    workspaceRoot?: string;
    onProgress?: (current: number, total: number, filePath: string, success: boolean, error?: Error) => void;
    onLeftOut?: (paths: readonly string[]) => void;
    firstDeploy?: FirstDeployUi;
  }): UiFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for UI operations');
    }
    
    return new UiFuture({
      parent: this.parent,
      siteId: this.siteId,
      uiUploadCredentialsRepo: this.parent.uiUploadCredentialsRepo,
      s3FilesRepoFactory: this.parent.s3FilesRepoFactory,
      uploadPath: params.path,
      ...(params.workspaceRoot !== undefined ? { workspaceRoot: params.workspaceRoot } : {}),
      onProgress: params.onProgress || (() => {}),
      ...(params.onLeftOut !== undefined ? { onLeftOut: params.onLeftOut } : {}),
      ...(params.firstDeploy !== undefined ? { firstDeploy: params.firstDeploy } : {})
    });
  }

  /** Upload every file of a folder as an asset; errs with a `WaldeUploadError` that names the files that did not arrive. */
  uploadAssetsFromFolder(params: { path: string; onProgress?: (current: number, total: number, filePath: string, success: boolean, error?: Error) => void }): AssetUploadFolderFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for asset operations');
    }
    return new AssetUploadFolderFuture({
      parent: this.parent,
      siteId: this.siteId,
      assetUploadCredentialsRepo: this.parent.assetUploadCredentialsRepo,
      s3AssetFilesRepoFactory: this.parent.s3AssetFilesRepoFactory,
      uploadPath: params.path,
      onProgress: params.onProgress || (() => {})
    });
  }

  asset(params: { key: string }): AssetFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for asset operations');
    }
    return new AssetFuture({
      parent: this.parent,
      siteId: this.siteId,
      assetKey: params.key,
      sitesRepo: this.sitesRepo,
      assetUploadCredentialsRepo: this.parent.assetUploadCredentialsRepo,
      s3AssetFilesRepoFactory: this.parent.s3AssetFilesRepoFactory,
      assetEventRepo: this.parent.assetEventRepo
    });
  }

  /**
   * The site's public asset manifest — the asset twin of the frontend
   * content manifest. An unauthenticated read of
   * `/_walde/manifests/assets.json` on the site origin; a missing manifest
   * object resolves to the empty list.
   */
  assets(): AssetManifestFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for asset operations');
    }
    return new AssetManifestFuture(
      new SiteAssetManifestReader(new SiteRecordOriginSource(this.sitesRepo, this.siteId), globalFetch),
      new AssetManifestDtoMapper()
    );
  }

  invalidateCache(): CacheInvalidationFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for cache operations');
    }
    return new CacheInvalidationFuture({
      parent: this.parent,
      siteId: this.siteId,
      cacheInvalidationRepo: this.parent.cacheInvalidationRepo
    });
  }

  cloud(): SiteCloudFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for cloud operations');
    }
    return new SiteCloudFuture({
      parent: this.parent,
      siteId: this.siteId,
    });
  }

  stores(): SiteStoresFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for store operations');
    }
    return new SiteStoresFuture({
      storeAdminRepo: this.parent.storeAdminRepo,
      siteId: this.siteId,
    });
  }

  /**
   * The site's file stores: `.list()`, and `.store({ name })` to list,
   * read, write, download and delete its files. Never mediated.
   */
  files(): SiteFilesFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for file store operations');
    }
    return new SiteFilesFuture({
      repository: this.parent.siteFilesRepo,
      transfer: this.parent.siteFileTransfer,
      siteId: this.siteId,
    });
  }

  /** The site's feeds: `.list()`. Never mediated. */
  feeds(): SiteFeedsFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for feed operations');
    }
    return new SiteFeedsFuture(this.parent.siteFeedsRepo, this.siteId);
  }

  /** The agents of the site that people can talk with: `.list()`. Never mediated. */
  agents(): SiteAgentsFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for agent operations');
    }
    return new SiteAgentsFuture(this.parent.siteAgentsRepo, this.siteId);
  }

  /** The site's cases: `.list()`, `.categories()`, `.people()` and `.workflows()`. Never mediated. */
  cases(): SiteCasesFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for case operations');
    }
    return new SiteCasesFuture(this.parent.caseChain.repository, this.siteId);
  }

  /** One case of the site, by the number people use or by its id. Never mediated. */
  case(params: CaseParams): SiteCaseFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for case operations');
    }
    return new SiteCaseFuture({ ...this.parent.caseChain, address: caseAddressOf(this.siteId, params) });
  }

  /** The workflows of the site: `.list()`, and `.run({ executionId })` for one of their runs. Never mediated. */
  workflows(): SiteWorkflowsFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for workflow operations');
    }
    return new SiteWorkflowsFuture(this.parent.siteWorkflowsRepo, this.siteId);
  }

  /** One workflow of the site: its figures, versions, definitions and runs. Never mediated. */
  workflow({ name }: { readonly name: string }): SiteWorkflowFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for workflow operations');
    }
    return new SiteWorkflowFuture(this.parent.siteWorkflowsRepo, { siteId: this.siteId, workflow: name });
  }

  /** The site's charts of accounts: `.list()`. Never mediated. */
  charts(): SiteChartsFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for chart operations');
    }
    return new SiteChartsFuture(this.parent.chartAdminRepo, this.siteId);
  }

  /** One chart of accounts of the site: `.book({ id })` reaches its accounts. Never mediated. */
  chart(params: { name: string }): SiteChartFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for chart operations');
    }
    return siteChartFuture(this.parent.chartAdminRepo, this.siteId, params);
  }

  /** The site's ledgers: `.list()`. Never mediated. */
  ledgers(): SiteLedgersFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for ledger operations');
    }
    return new SiteLedgersFuture(this.parent.ledgerAdminRepo, this.siteId);
  }

  /** One ledger of the site: `.book({ id })` reaches its entries and balances. Never mediated. */
  ledger(params: { name: string }): SiteLedgerFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for ledger operations');
    }
    return siteLedgerFuture(this.parent.ledgerAdminRepo, this.siteId, params);
  }

  /** The site's cloud-code task errors: look an error id up with `.find({ errorId })`. */
  taskErrors(): SiteTaskErrorsFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for task error operations');
    }
    return new SiteTaskErrorsFuture({
      siteTaskErrorRepo: this.parent.siteTaskErrorRepo,
      siteId: this.siteId,
    });
  }

  userPools(): SiteUserPoolsFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for user pool operations');
    }
    return new SiteUserPoolsFuture({
      sitesRepo: this.sitesRepo,
      siteId: this.siteId,
    });
  }

  userPool(params: { name: string }): SiteUserPoolFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for user pool operations');
    }
    return new SiteUserPoolFuture({
      repo: this.parent.siteUserPoolRepo,
      siteId: this.siteId,
      poolName: params.name,
    });
  }

  environment(): SiteEnvironmentFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for environment operations');
    }
    return new SiteEnvironmentFuture({
      siteEnvironmentRepo: this.parent.siteEnvironmentRepo,
      siteId: this.siteId,
    });
  }

  /** The site's recent cloud code deploys: `.deploys().list({ limit })`. */
  deploys(): SiteDeploysFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for deploy operations');
    }
    return new SiteDeploysFuture({
      cloudApiDeploysRepo: this.parent.cloudApiDeploysRepo,
      siteId: this.siteId,
    });
  }

  /** One cloud code deploy of the site: `.deploy({ deployId }).status()`. */
  deploy(params: { deployId: string }): SiteDeployFuture {
    if (!this.siteId) {
      throw new WaldeConfigurationError('Site ID required for deploy operations');
    }
    return new SiteDeployFuture({
      cloudApiDeploysRepo: this.parent.cloudApiDeploysRepo,
      siteId: this.siteId,
      deployId: params.deployId,
    });
  }

  async resolve(): Promise<Result<T, string>> {
    return (await this.resolveUntyped()) as Result<T, string>;
  }

  private async resolveUntyped(): Promise<Result<SiteFutureValue, string>> {
    if (!this.operation) {
      return err('No operation specified');
    }

    switch (this.operation) {
      case 'create': {
        if (this.name === undefined) {
          return err('Name required for create operation');
        }
        if (!this.region) {
          return err('Region required for create operation');
        }
        const createSite = new CreateSite(this.sitesRepo);
        return await createSite.execute(this.name, this.region, this.defaultLocale);
      }
      case 'associateCertificates': {
        if (!this.siteId) {
          return err('Site ID required for associateCertificates operation');
        }
        const associateCerts = new AssociateSiteCertificates(this.sitesRepo);
        return await associateCerts.execute(this.siteId);
      }
      case 'addCustomDomain': {
        if (!this.siteId) {
          return err('Site ID required for addCustomDomain operation');
        }
        if (!this.domain) {
          return err('Domain required for addCustomDomain operation');
        }
        const addCustomDomain = new AddCustomDomainToSite(this.sitesRepo);
        return await addCustomDomain.execute(this.siteId, this.domain);
      }
      case 'setDefaultLocale': {
        if (!this.siteId) {
          return err('Site ID required for setDefaultLocale operation');
        }
        if (!this.locale) {
          return err('Locale required for setDefaultLocale operation');
        }
        const setDefaultLocale = new SetSiteDefaultLocale(this.sitesRepo);
        return await setDefaultLocale.execute(this.siteId, this.locale);
      }
      case 'ready': {
        if (!this.siteId) {
          return err('Site ID required for ready operation');
        }
        if (this.readyTimeoutMs === undefined) {
          return err('Timeout is required for ready operation');
        }
        return await this.pollUntilReady(this.siteId, this.readyTimeoutMs, this.readyTargetState);
      }
      case 'delete': {
        if (!this.siteId) {
          return err('Site ID required for delete operation');
        }
        const deleteSite = new DeleteSite(this.sitesRepo);
        return await deleteSite.execute(this.siteId);
      }
      case 'get': {
        if (!this.siteId) {
          return err('Site ID required for get operation');
        }
        const site = await this.sitesRepo.get(this.siteId);
        return ok(site);
      }
      default:
        return err(`Unknown operation: ${this.operation}`);
    }
  }

  private async pollUntilReady(siteId: string, timeoutMs: number, targetState: SiteState): Promise<Result<Site, string>> {
    const startTime = Date.now();
    let intervalMs = INITIAL_POLL_INTERVAL_MS;
    let lastError: unknown = null;
    let resolvedTargetState = targetState;

    while (true) {
      const elapsed = Date.now() - startTime;
      if (elapsed >= timeoutMs) {
        const detail = lastError instanceof Error ? `: ${lastError.message}` : '';
        return err(`Timed out waiting for site to reach ${resolvedTargetState}${detail}`);
      }

      try {
        const site = await this.sitesRepo.get(siteId);
        lastError = null;

        if (
          resolvedTargetState === SiteState.UPDATED &&
          (site.state === SiteState.DELETE_REQUESTED || site.state === SiteState.DELETED)
        ) {
          resolvedTargetState = SiteState.DELETED;
        }

        if (site.state === resolvedTargetState) {
          return ok(site);
        }

        if (site.state === SiteState.ERROR) {
          return err(`Site transitioned to ERROR while waiting for ${resolvedTargetState}`);
        }
      } catch (error: unknown) {
        lastError = error;
      }

      await new Promise(resolve => setTimeout(resolve, intervalMs));
      intervalMs = Math.min(intervalMs * 2, MAX_POLL_INTERVAL_MS);
    }
  }
}
