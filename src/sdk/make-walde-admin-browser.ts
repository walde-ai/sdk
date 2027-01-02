import { CredentialsProvider } from './domain/ports/out/credentials-provider';
import { IWebSocketClientFactory } from './domain/ports/in/web-socket-client-factory';
import { BrowserWebSocketClientFactory } from './infra/adapters/browser-web-socket-client-factory';
import { BrowserCognitoTokenRefreshProvider } from './infra/adapters/browser-cognito-token-refresh-provider';
import { NoOpS3FilesRepoFactory } from './infra/adapters/noop-s3-files-repo-factory';
import { NoOpS3AssetFilesRepoFactory } from './infra/adapters/noop-s3-asset-files-repo-factory';
import { AdminHttpClient } from './infra/adapters/admin-http-client';
import { FetchImplementation } from './infra/adapters/http-request-handler';
import { ApiClient } from './infra/adapters/api-client';
import { DefaultTokenProvider } from './infra/adapters/default-token-provider';
import { HttpSiteRepository } from './infra/adapters/repositories/http-site-repo';
import { HttpProjectRepository } from './infra/adapters/repositories/http-project-repo';
import { HttpBriefRepository } from './infra/adapters/repositories/http-brief-repo';
import { HttpEstimateRepository } from './infra/adapters/repositories/http-estimate-repo';
import { HttpKnowledgeBaseRepository } from './infra/adapters/repositories/http-knowledge-base-repo';
import { HttpFormatRepository } from './infra/adapters/repositories/http-format-repo';
import { HttpChatSessionRepository } from './infra/adapters/repositories/http-chat-session-repo';
import { HttpVoiceCallsRepository } from './infra/adapters/repositories/http-voice-calls-repo';
import { HttpConversationsRepository } from './infra/adapters/repositories/http-conversations-repo';
import { HttpConversationResourcesRepository } from './infra/adapters/repositories/http-conversation-resources-repo';
import { HttpUsageRepository } from './infra/adapters/repositories/http-usage-repo';
import { HttpBillingRepository } from './infra/adapters/repositories/http-billing-repo';
import { HttpOpenItemsRepository } from './infra/adapters/repositories/http-open-items-repo';
import { HttpInboxNotesRepository } from './infra/adapters/repositories/http-inbox-notes-repo';
import { HttpPushDevicesRepository } from './infra/adapters/repositories/http-push-devices-repo';
import { HttpGitHubRepository } from './infra/adapters/repositories/http-github-repo';
import { HttpMeRepository } from './infra/adapters/repositories/http-me-repo';
import { HttpMembersRepository } from './infra/adapters/repositories/http-members-repo';
import { HttpStripeRepository } from './infra/adapters/repositories/http-stripe-repo';
import { HttpLinkedAccountsRepository } from './infra/adapters/repositories/http-linked-accounts-repo';
import { HttpWhatsAppRepository } from './infra/adapters/repositories/http-whatsapp-repo';
import { HttpAutoTopUpRepository } from './infra/adapters/repositories/http-auto-top-up-repo';
import { HttpBillingStandingRepository } from './infra/adapters/repositories/http-billing-standing-repo';
import { HttpStoreAdminRepository } from './infra/adapters/repositories/http-store-admin-repo';
import { HttpChartAdminRepository } from './infra/adapters/repositories/http-chart-admin-repo';
import { HttpSiteAgentsRepository } from './infra/adapters/repositories/http-site-agents-repo';
import { HttpSiteWorkflowsRepository } from './infra/adapters/repositories/http-site-workflows-repo';
import { HttpSiteFeedsRepository } from './infra/adapters/repositories/http-site-feeds-repo';
import { makeCaseChain } from './infra/factories/case-chain-factory';
import { HttpSiteFilesRepository } from './infra/adapters/repositories/http-site-files-repo';
import { HttpLedgerAdminRepository } from './infra/adapters/repositories/http-ledger-admin-repo';
import { HttpSiteEnvironmentRepository } from './infra/adapters/repositories/http-site-environment-repo';
import { HttpCloudApiDeploysRepository } from './infra/adapters/repositories/http-cloud-api-deploys-repo';
import { HttpProjectDeploymentsRepository } from './infra/adapters/repositories/http-project-deployments-repo';
import { HttpSiteTaskErrorRepository } from './infra/adapters/repositories/http-site-task-error-repo';
import { HttpContentRepo } from './infra/adapters/http/http-content-repo';
import { HttpAssetEventRepo } from './infra/adapters/repositories/http-asset-event-repo';
import { WriterApiAwsUiUploadCredentialsRepo } from './infra/adapters/repositories/writer-api-aws-ui-upload-credentials-repo';
import { WriterApiAssetUploadCredentialsRepo } from './infra/adapters/repositories/writer-api-asset-upload-credentials-repo';
import { HttpCacheInvalidationRepo } from './infra/adapters/repositories/http-cache-invalidation-repo';
import { WaldeAdminBrowser, WaldeAdminBrowserConfig } from './infra/futures/walde-admin-browser';
import { BackendCommunication } from './domain/ports/out/backend-communication';
import { FutureMediator } from './domain/ports/out/future-mediator';
import { TokenRefreshProvider } from './domain/ports/out/token-refresh-provider';

export interface WaldeAdminBrowserConfigInput {
  credentialsProvider: CredentialsProvider;
  endpoint: string;
  wsEndpoint: string;
  clientId: string;
  region: string;
  userPoolId: string;
  webSocketClientFactory?: IWebSocketClientFactory;
  /**
   * What renews the tokens near their expiry, by default Cognito itself. An
   * application passes its own to learn when a renewal is refused.
   */
  tokenRefreshProvider?: TokenRefreshProvider;
  /**
   * Optional mediation port for mediable futures (reads whose params and
   * result are structured-clone-safe). When present, a mediable future
   * offers its dehydrated descriptor to the mediator on `resolve()` and
   * honors a returned serialized result; when absent, declining, or failing,
   * the future executes locally exactly as before.
   */
  mediator?: FutureMediator;
  /**
   * Optional fetch implementation threaded into the admin HTTP client.
   * Defaults to the global fetch. Install `createLoggingFetch` here to make
   * unmediated direct requests visible.
   */
  fetchImpl?: FetchImplementation;
}

function createBrowserAdminConfig(config: WaldeAdminBrowserConfigInput): WaldeAdminBrowserConfig {
  const webSocketClientFactory = config.webSocketClientFactory ?? new BrowserWebSocketClientFactory();
  const tokenRefreshProvider =
    config.tokenRefreshProvider ?? new BrowserCognitoTokenRefreshProvider(config.clientId, config.userPoolId, config.region);
  const tokenProvider = new DefaultTokenProvider(config.credentialsProvider, tokenRefreshProvider);
  const httpClient = new AdminHttpClient(config.endpoint, tokenProvider, config.fetchImpl);
  const backendCommunication: BackendCommunication = new ApiClient(httpClient);
  const apiClient = backendCommunication as ApiClient;
  const formatsRepo = new HttpFormatRepository(apiClient);

  return {
    credentialsProvider: config.credentialsProvider,
    sitesRepo: new HttpSiteRepository(apiClient),
    projectsRepo: new HttpProjectRepository(apiClient),
    briefRepo: new HttpBriefRepository(apiClient),
    estimateRepo: new HttpEstimateRepository(apiClient),
    knowledgeBaseRepo: new HttpKnowledgeBaseRepository(apiClient),
    formatsRepo,
    contentRepo: new HttpContentRepo(apiClient, formatsRepo),
    uiUploadCredentialsRepo: new WriterApiAwsUiUploadCredentialsRepo(apiClient),
    assetUploadCredentialsRepo: new WriterApiAssetUploadCredentialsRepo(apiClient),
    cacheInvalidationRepo: new HttpCacheInvalidationRepo(apiClient),
    s3FilesRepoFactory: new NoOpS3FilesRepoFactory(),
    s3AssetFilesRepoFactory: new NoOpS3AssetFilesRepoFactory(),
    backendCommunication,
    wsEndpoint: config.wsEndpoint,
    tokenProvider,
    tokenRefreshProvider,
    webSocketClientFactory,
    assetEventRepo: new HttpAssetEventRepo(apiClient),
    chatSessionRepo: new HttpChatSessionRepository(apiClient),
    voiceCallsRepo: new HttpVoiceCallsRepository(apiClient),
    conversationsRepo: new HttpConversationsRepository(apiClient),
    conversationResourcesRepo: new HttpConversationResourcesRepository(apiClient),
    usageRepo: new HttpUsageRepository(apiClient),
    billingRepo: new HttpBillingRepository(apiClient),
    autoTopUpRepo: new HttpAutoTopUpRepository(apiClient),
    billingStandingRepo: new HttpBillingStandingRepository(apiClient),
    githubRepo: new HttpGitHubRepository(apiClient),
    whatsappRepo: new HttpWhatsAppRepository(apiClient),
    meRepo: new HttpMeRepository(apiClient),
    membersRepo: new HttpMembersRepository(apiClient),
    stripeRepo: new HttpStripeRepository(apiClient),
    openItemsRepo: new HttpOpenItemsRepository(apiClient),
    linkedAccountsRepo: new HttpLinkedAccountsRepository(apiClient),
    inboxNotesRepo: new HttpInboxNotesRepository(apiClient),
    pushDevicesRepo: new HttpPushDevicesRepository(apiClient),
    storeAdminRepo: new HttpStoreAdminRepository(apiClient),
    chartAdminRepo: new HttpChartAdminRepository(apiClient),
    siteFilesRepo: new HttpSiteFilesRepository(apiClient),
    siteFeedsRepo: new HttpSiteFeedsRepository(apiClient),
    siteAgentsRepo: new HttpSiteAgentsRepository(apiClient),
    caseChain: makeCaseChain({ apiClient, disk: null }),
    siteWorkflowsRepo: new HttpSiteWorkflowsRepository(apiClient),
    ledgerAdminRepo: new HttpLedgerAdminRepository(apiClient),
    siteEnvironmentRepo: new HttpSiteEnvironmentRepository(apiClient),
    cloudApiDeploysRepo: new HttpCloudApiDeploysRepository(apiClient),
    projectDeploymentsRepo: new HttpProjectDeploymentsRepository(apiClient),
    siteTaskErrorRepo: new HttpSiteTaskErrorRepository(apiClient),
    mediator: config.mediator,
  };
}

/**
 * Browser entry point for creating WaldeAdmin instances.
 * Wires browser-compatible dependencies into a browser-safe admin graph that
 * avoids Node-only futures and adapters.
 */
export function MakeWaldeAdmin(config: WaldeAdminBrowserConfigInput): WaldeAdminBrowser {
  const browserAdminConfig = createBrowserAdminConfig(config);
  return new WaldeAdminBrowser(browserAdminConfig);
}
