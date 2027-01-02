import { HttpSiteAgentsRepository } from '@/sdk/infra/adapters/repositories/http-site-agents-repo';
import { HttpSiteFeedsRepository } from '@/sdk/infra/adapters/repositories/http-site-feeds-repo';
import { HttpSiteVersionsRepository } from '@/sdk/infra/adapters/repositories/http-site-versions-repo';
import { HttpSiteWorkflowsRepository } from '@/sdk/infra/adapters/repositories/http-site-workflows-repo';
import { makeCaseChain } from './case-chain-factory';
import { HttpSiteFilesRepository } from '@/sdk/infra/adapters/repositories/http-site-files-repo';
import { NodeSiteFileTransfer } from '@/sdk/infra/adapters/files/node-site-file-transfer';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { CredentialsProvider } from '@/sdk/domain/ports/out/credentials-provider';
import { SiteRepository } from '@/sdk/domain/ports/out/site-repository';
import { ContentRepo } from '@/sdk/domain/ports/out/content-repo';
import { WorkspaceConfigRepo } from '@/sdk/domain/ports/out/workspace-config-repo';
import { UiUploadCredentialsRepo } from '@/sdk/domain/ports/out/ui-upload-credentials-repo';
import { AssetUploadCredentialsRepo } from '@/sdk/domain/ports/out/asset-upload-credentials-repo';
import { CacheInvalidationRepo } from '@/sdk/domain/ports/out/cache-invalidation-repo';
import { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import { S3ClientFactory } from '@/sdk/domain/ports/out/s3-client-factory';
import { S3FilesRepoFactory } from '@/sdk/domain/interactors/ui/upload-ui-from-folder';
import { AssetS3FilesRepoFactory } from '@/sdk/domain/interactors/asset/upload-asset-from-folder';
import { TokenRefreshProvider } from '@/sdk/domain/ports/out/token-refresh-provider';
import { HttpSiteRepository } from '@/sdk/infra/adapters/repositories/http-site-repo';
import { HttpProjectRepository } from '@/sdk/infra/adapters/repositories/http-project-repo';
import { HttpBriefRepository } from '@/sdk/infra/adapters/repositories/http-brief-repo';
import { HttpEstimateRepository } from '@/sdk/infra/adapters/repositories/http-estimate-repo';
import { HttpShareRepository } from '@/sdk/infra/adapters/repositories/http-share-repo';
import { HttpProfileRepository } from '@/sdk/infra/adapters/repositories/http-profile-repo';
import { HttpSessionContextRepository } from '@/sdk/infra/adapters/repositories/http-session-context-repo';
import { HttpUsageRepository } from '@/sdk/infra/adapters/repositories/http-usage-repo';
import { HttpBillingRepository } from '@/sdk/infra/adapters/repositories/http-billing-repo';
import { HttpOpenItemsRepository } from '@/sdk/infra/adapters/repositories/http-open-items-repo';
import { HttpInboxNotesRepository } from '@/sdk/infra/adapters/repositories/http-inbox-notes-repo';
import { HttpGitHubRepository } from '@/sdk/infra/adapters/repositories/http-github-repo';
import { HttpMeRepository } from '@/sdk/infra/adapters/repositories/http-me-repo';
import { HttpMembersRepository } from '@/sdk/infra/adapters/repositories/http-members-repo';
import { HttpStripeRepository } from '@/sdk/infra/adapters/repositories/http-stripe-repo';
import { HttpLinkedAccountsRepository } from '@/sdk/infra/adapters/repositories/http-linked-accounts-repo';
import { HttpWhatsAppRepository } from '@/sdk/infra/adapters/repositories/http-whatsapp-repo';
import { HttpAutoTopUpRepository } from '@/sdk/infra/adapters/repositories/http-auto-top-up-repo';
import { HttpBillingStandingRepository } from '@/sdk/infra/adapters/repositories/http-billing-standing-repo';
import { HttpStoreAdminRepository } from '@/sdk/infra/adapters/repositories/http-store-admin-repo';
import { HttpChartAdminRepository } from '@/sdk/infra/adapters/repositories/http-chart-admin-repo';
import { HttpLedgerAdminRepository } from '@/sdk/infra/adapters/repositories/http-ledger-admin-repo';
import { HttpSiteEnvironmentRepository } from '@/sdk/infra/adapters/repositories/http-site-environment-repo';
import { HttpCloudApiDeploysRepository } from '@/sdk/infra/adapters/repositories/http-cloud-api-deploys-repo';
import { HttpProjectDeploymentsRepository } from '@/sdk/infra/adapters/repositories/http-project-deployments-repo';
import { HttpSiteTaskErrorRepository } from '@/sdk/infra/adapters/repositories/http-site-task-error-repo';
import { HttpSiteUserPoolRepo } from '@/sdk/infra/adapters/repositories/http-site-user-pool-repo';
import { HttpKnowledgeBaseRepository } from '@/sdk/infra/adapters/repositories/http-knowledge-base-repo';
import { HttpFormatRepository } from '@/sdk/infra/adapters/repositories/http-format-repo';
import { HttpChatSessionRepository } from '@/sdk/infra/adapters/repositories/http-chat-session-repo';
import { HttpVoiceCallsRepository } from '@/sdk/infra/adapters/repositories/http-voice-calls-repo';
import { HttpConversationsRepository } from '@/sdk/infra/adapters/repositories/http-conversations-repo';
import { HttpConversationResourcesRepository } from '@/sdk/infra/adapters/repositories/http-conversation-resources-repo';
import { HttpContentRepo } from '@/sdk/infra/adapters/http/http-content-repo';
import { HttpAssetEventRepo } from '@/sdk/infra/adapters/repositories/http-asset-event-repo';
import { WriterApiAwsUiUploadCredentialsRepo } from '@/sdk/infra/adapters/repositories/writer-api-aws-ui-upload-credentials-repo';
import { WriterApiAssetUploadCredentialsRepo } from '@/sdk/infra/adapters/repositories/writer-api-asset-upload-credentials-repo';
import { HttpCacheInvalidationRepo } from '@/sdk/infra/adapters/repositories/http-cache-invalidation-repo';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';
import { DefaultTokenProvider } from '@/sdk/infra/adapters/default-token-provider';
import { IWebSocketClientFactory } from '@/sdk/domain/ports/in/web-socket-client-factory';

export interface WaldeAdminFactoryConfig {
  credentialsProvider: CredentialsProvider;
  endpoint: string;
  wsEndpoint: string;
  clientId: string;
  region: string;
  webSocketClientFactory: IWebSocketClientFactory;
  tokenRefreshProvider: TokenRefreshProvider;
  s3ClientFactory: S3ClientFactory;
  s3FilesRepoFactory: S3FilesRepoFactory;
  s3AssetFilesRepoFactory: AssetS3FilesRepoFactory;
  workspaceConfigRepo?: WorkspaceConfigRepo;
}

/**
 * Environment-agnostic factory for creating properly configured WaldeAdmin instances.
 * All environment-specific dependencies are accepted as config parameters.
 */
export class WaldeAdminFactory {
  public static createAdmin(config: WaldeAdminFactoryConfig): WaldeAdmin {
    const tokenProvider = new DefaultTokenProvider(
      config.credentialsProvider,
      config.tokenRefreshProvider
    );
    const httpClient = new AdminHttpClient(config.endpoint, tokenProvider);
    const apiClient = new ApiClient(httpClient);
    const sitesRepo: SiteRepository = new HttpSiteRepository(apiClient);
    const projectsRepo = new HttpProjectRepository(apiClient);
    const briefRepo = new HttpBriefRepository(apiClient);
    const estimateRepo = new HttpEstimateRepository(apiClient);
    const shareRepo = new HttpShareRepository(apiClient);
    const profileRepo = new HttpProfileRepository(apiClient);
    const sessionContextRepo = new HttpSessionContextRepository(apiClient);
    const usageRepo = new HttpUsageRepository(apiClient);
    const billingRepo = new HttpBillingRepository(apiClient);
    const autoTopUpRepo = new HttpAutoTopUpRepository(apiClient);
    const billingStandingRepo = new HttpBillingStandingRepository(apiClient);
    const githubRepo = new HttpGitHubRepository(apiClient);
    const whatsappRepo = new HttpWhatsAppRepository(apiClient);
    const stripeRepo = new HttpStripeRepository(apiClient);
    const openItemsRepo = new HttpOpenItemsRepository(apiClient);
    const inboxNotesRepo = new HttpInboxNotesRepository(apiClient);
    const storeAdminRepo = new HttpStoreAdminRepository(apiClient);
    const chartAdminRepo = new HttpChartAdminRepository(apiClient);
    const siteFilesRepo = new HttpSiteFilesRepository(apiClient);
    const siteFeedsRepo = new HttpSiteFeedsRepository(apiClient);
    const siteAgentsRepo = new HttpSiteAgentsRepository(apiClient);
    const siteFileTransfer = new NodeSiteFileTransfer();
    const caseChain = makeCaseChain({ apiClient, disk: siteFileTransfer });
    const ledgerAdminRepo = new HttpLedgerAdminRepository(apiClient);
    const siteEnvironmentRepo = new HttpSiteEnvironmentRepository(apiClient);
    const cloudApiDeploysRepo = new HttpCloudApiDeploysRepository(apiClient);
    const projectDeploymentsRepo = new HttpProjectDeploymentsRepository(apiClient);
    const siteTaskErrorRepo = new HttpSiteTaskErrorRepository(apiClient);
    const siteUserPoolRepo = new HttpSiteUserPoolRepo(apiClient);
    const knowledgeBaseRepo = new HttpKnowledgeBaseRepository(apiClient);
    const formatsRepo = new HttpFormatRepository(apiClient);
    const chatSessionRepo = new HttpChatSessionRepository(apiClient);
    const conversationsRepo = new HttpConversationsRepository(apiClient);
    const conversationResourcesRepo = new HttpConversationResourcesRepository(apiClient);
    const contentRepo: ContentRepo = new HttpContentRepo(apiClient, formatsRepo);
    const assetEventRepo = new HttpAssetEventRepo(apiClient);
    const uiUploadCredentialsRepo: UiUploadCredentialsRepo = new WriterApiAwsUiUploadCredentialsRepo(apiClient);
    const assetUploadCredentialsRepo: AssetUploadCredentialsRepo = new WriterApiAssetUploadCredentialsRepo(apiClient);
    const cacheInvalidationRepo: CacheInvalidationRepo = new HttpCacheInvalidationRepo(apiClient);
    const s3FilesRepoFactory: S3FilesRepoFactory = config.s3FilesRepoFactory;
    const s3AssetFilesRepoFactory = config.s3AssetFilesRepoFactory;
    const backendCommunication: BackendCommunication = apiClient;

    const adminConfig = {
      endpoint: config.endpoint,
      wsEndpoint: config.wsEndpoint,
      clientId: config.clientId,
      region: config.region,
      userPoolId: '',
      s3ClientFactory: config.s3ClientFactory,
    };

    return new WaldeAdmin({
      credentialsProvider: config.credentialsProvider,
      sitesRepo,
      projectsRepo,
      briefRepo,
      estimateRepo,
      shareRepo,
      knowledgeBaseRepo,
      formatsRepo,
      contentRepo,
      workspaceConfigRepo: config.workspaceConfigRepo,
      uiUploadCredentialsRepo,
      assetUploadCredentialsRepo,
      cacheInvalidationRepo,
      s3FilesRepoFactory,
      s3AssetFilesRepoFactory,
      backendCommunication,
      config: adminConfig,
      tokenProvider,
      tokenRefreshProvider: config.tokenRefreshProvider,
      webSocketClientFactory: config.webSocketClientFactory,
      wsEndpoint: config.wsEndpoint,
      assetEventRepo,
      chatSessionRepo,
      voiceCallsRepo: new HttpVoiceCallsRepository(apiClient),
      conversationsRepo,
      conversationResourcesRepo,
      profileRepo,
      sessionContextRepo,
      usageRepo,
      billingRepo,
      autoTopUpRepo,
      billingStandingRepo,
      githubRepo,
      whatsappRepo,
      meRepo: new HttpMeRepository(apiClient),
      membersRepo: new HttpMembersRepository(apiClient),
      stripeRepo,
      openItemsRepo,
      linkedAccountsRepo: new HttpLinkedAccountsRepository(apiClient),
      inboxNotesRepo,
      storeAdminRepo,
      chartAdminRepo,
      siteFilesRepo,
      siteFeedsRepo,
      siteAgentsRepo,
      siteFileTransfer,
      caseChain,
      siteVersionsRepo: new HttpSiteVersionsRepository(apiClient),
      siteWorkflowsRepo: new HttpSiteWorkflowsRepository(apiClient),
      ledgerAdminRepo,
      siteEnvironmentRepo,
      cloudApiDeploysRepo,
      projectDeploymentsRepo,
      siteTaskErrorRepo,
      siteUserPoolRepo,
    });
  }
}
