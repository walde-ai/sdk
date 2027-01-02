import type { AutoTopUpRepository } from '@/sdk/domain/ports/out/auto-top-up-repository';
import type { BillingStandingRepository } from '@/sdk/domain/ports/out/billing-standing-repository';
import { AgentAvailabilityFuture } from './agent-availability-future';
import type { ISiteAgentsRepository } from '@/sdk/domain/ports/out/site-agents-repository';
import type { ISiteFeedsRepository } from '@/sdk/domain/ports/out/site-feeds-repository';
import type { SiteVersionsRepository } from '@/sdk/domain/ports/out/site-versions-repository';
import type { SiteWorkflowsRepository } from '@/sdk/domain/ports/out/site-workflows-repository';
import type { CaseChainDependencies } from './site-case-future';
import type { SiteFilesRepository } from '@/sdk/domain/ports/out/site-files-repository';
import type { ISiteFileTransfer } from '@/sdk/domain/ports/out/site-file-transfer';
import { Future, Result } from '@/std';
import { CredentialsFuture } from './credentials-future';
import { SitesFuture } from './sites-future';
import { SiteFuture } from './site-future';
import { ProjectsFuture } from './projects-future';
import { ProjectFuture } from './project-future';
import { BriefsFuture } from './briefs-future';
import { BriefFuture } from './brief-future';
import { EstimatesFuture } from './estimates-future';
import { EstimateFuture } from './estimate-future';
import { SharesFuture } from './shares-future';
import { KnowledgeBaseFuture } from './knowledge-base-future';
import { FormatsFuture } from './formats-future';
import { TenantFuture } from './tenant-future';
import { SessionContextFuture } from './session-context-future';
import { UsageFuture } from './usage-future';
import { BillingFuture } from './billing-future';
import { GitHubFuture } from './github-future';
import { MeFuture } from './me-future';
import { MemberFuture } from './member-future';
import { MembersFuture } from './members-future';
import { StripeFuture } from './stripe-future';
import { LinkedAccountFuture, LinkedAccountsFuture } from './linked-accounts-future';
import { WhatsAppFuture } from './whatsapp-future';
import { OpenItemsFuture } from './open-items-future';
import type { OpenItemsRepository } from '@/sdk/domain/ports/out/open-items-repository';
import type { LinkedAccountKey } from '@/sdk/domain/entities/linked-account';
import type { GitHubIntegrationRepository } from '@/sdk/domain/ports/out/github-integration-repository';
import type { MeRepository } from '@/sdk/domain/ports/out/me-repository';
import type { MembersRepository } from '@/sdk/domain/ports/out/members-repository';
import type { StripeRepository } from '@/sdk/domain/ports/out/stripe-repository';
import type { LinkedAccountsRepository } from '@/sdk/domain/ports/out/linked-accounts-repository';
import type { WhatsAppRepository } from '@/sdk/domain/ports/out/whatsapp-repository';
import { WorkspaceFuture } from './workspace-future';
import { ApiFuture } from './api-future';
import { WebSocketFuture } from './web-socket-future';
import { ChatsFuture } from './chats-future';
import { ChatsPageFuture } from './chats-page-future';
import { InboxFuture } from './inbox-future';
import type { ListPageInput } from '@/sdk/domain/entities/list-page';
import type { InboxNotesRepository } from '@/sdk/domain/ports/out/inbox-notes-repository';
import { ConversationsFuture } from './conversations-future';
import { ConversationResourcesFuture } from './conversation-resources-future';
import { HttpConversationsRepository } from '../adapters/repositories/http-conversations-repo';
import { HttpConversationResourcesRepository } from '../adapters/repositories/http-conversation-resources-repo';
import { ChatFuture } from './chat-future';
import { CallFuture, CallsFuture } from './calls-future';
import { CredentialsProvider } from '@/sdk/domain/ports/out/credentials-provider';
import { SiteRepository } from '@/sdk/domain/ports/out/site-repository';
import { ProjectRepository } from '@/sdk/domain/ports/out/project-repository';
import { BriefRepository } from '@/sdk/domain/ports/out/brief-repository';
import { EstimateRepository } from '@/sdk/domain/ports/out/estimate-repository';
import { ShareRepository } from '@/sdk/domain/ports/out/share-repository';
import { ProfileRepository } from '@/sdk/domain/ports/out/profile-repository';
import { SessionContextRepository } from '@/sdk/domain/ports/out/session-context-repository';
import { UsageRepository } from '@/sdk/domain/ports/out/usage-repository';
import type { BillingRepository } from '@/sdk/domain/ports/out/billing-repository';
import { StoreAdminRepository } from '@/sdk/domain/ports/out/store-admin-repository';
import type { ChartAdminRepository } from '@/sdk/domain/ports/out/chart-admin-repository';
import type { LedgerAdminRepository } from '@/sdk/domain/ports/out/ledger-admin-repository';
import { SiteEnvironmentRepository } from '@/sdk/domain/ports/out/site-environment-repository';
import type { CloudApiDeploysRepository } from '@/sdk/domain/ports/out/cloud-api-deploys-repository';
import type { ProjectDeploymentsRepository } from '@/sdk/domain/ports/out/project-deployments-repository';
import { SiteTaskErrorRepository } from '@/sdk/domain/ports/out/site-task-error-repository';
import { SiteUserPoolRepository } from '@/sdk/domain/ports/out/site-user-pool-repository';
import { KnowledgeBaseRepository } from '@/sdk/domain/ports/out/knowledge-base-repository';
import { FormatRepository } from '@/sdk/domain/ports/out/format-repository';
import { ContentRepo } from '@/sdk/domain/ports/out/content-repo';
import { WorkspaceConfigRepo } from '@/sdk/domain/ports/out/workspace-config-repo';
import { WaldeConfigurationError, WaldeUsageError } from '@/sdk/domain/errors';
import { UiUploadCredentialsRepo } from '@/sdk/domain/ports/out/ui-upload-credentials-repo';
import { AssetUploadCredentialsRepo } from '@/sdk/domain/ports/out/asset-upload-credentials-repo';
import { CacheInvalidationRepo } from '@/sdk/domain/ports/out/cache-invalidation-repo';
import { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import { S3FilesRepoFactory } from '@/sdk/domain/interactors/ui/upload-ui-from-folder';
import { AssetS3FilesRepoFactory } from '@/sdk/domain/interactors/asset/upload-asset-from-folder';
import { InitWorkspace } from '@/sdk/domain/interactors/workspace/init-workspace';
import { CreateProjectWorkspace } from '@/sdk/domain/interactors/workspace/create-project-workspace';
import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { WaldeAdminConfigData } from '@/sdk/domain/entities';
import { IAssetEventRepo } from '@/sdk/domain/ports/out/asset-event-repo';
import { IWebSocketClientFactory } from '@/sdk/domain/ports/in/web-socket-client-factory';
import { TokenProvider } from '@/sdk/domain/ports/in/token-provider';
import { TokenRefreshProvider } from '@/sdk/domain/ports/out/token-refresh-provider';
import { ChatSessionRepository } from '@/sdk/domain/ports/out/chat-session-repository';
import type { VoiceCallsRepository } from '@/sdk/domain/ports/out/voice-calls-repository';

interface WaldeAdminConfig {
  credentialsProvider: CredentialsProvider;
  sitesRepo: SiteRepository;
  projectsRepo: ProjectRepository;
  briefRepo: BriefRepository;
  estimateRepo: EstimateRepository;
  shareRepo: ShareRepository;
  knowledgeBaseRepo: KnowledgeBaseRepository;
  formatsRepo: FormatRepository;
  contentRepo: ContentRepo;
  workspaceConfigRepo?: WorkspaceConfigRepo;
  uiUploadCredentialsRepo: UiUploadCredentialsRepo;
  assetUploadCredentialsRepo: AssetUploadCredentialsRepo;
  cacheInvalidationRepo: CacheInvalidationRepo;
  s3FilesRepoFactory: S3FilesRepoFactory;
  s3AssetFilesRepoFactory: AssetS3FilesRepoFactory;
  backendCommunication: BackendCommunication;
  config: WaldeAdminConfigData;
  tokenProvider: TokenProvider;
  tokenRefreshProvider: TokenRefreshProvider;
  webSocketClientFactory: IWebSocketClientFactory;
  wsEndpoint: string;
  assetEventRepo: IAssetEventRepo;
  chatSessionRepo: ChatSessionRepository;
  /** The routes of voice calls; never mediated. */
  voiceCallsRepo: VoiceCallsRepository;
  conversationsRepo: HttpConversationsRepository;
  conversationResourcesRepo: HttpConversationResourcesRepository;
  profileRepo: ProfileRepository;
  sessionContextRepo: SessionContextRepository;
  usageRepo: UsageRepository;
  /** The customer billing routes (spec issues/2026-12-19-stripe-billing). */
  billingRepo: BillingRepository;
  /** The auto top-up routes (spec issues/2026-12-19-stripe-billing, spec-03); never mediated. */
  autoTopUpRepo: AutoTopUpRepository;
  /** The billing standing, settlement, and agent availability routes (spec-04); never mediated. */
  billingStandingRepo: BillingStandingRepository;
  /** The GitHub integration routes (spec issues/2026-12-18-github-integration, spec-02); never mediated. */
  githubRepo: GitHubIntegrationRepository;
  /** The routes of the tenant's own WhatsApp numbers (spec issues/2026-12-23-whatsapp-connector, spec-01); never mediated. */
  whatsappRepo: WhatsAppRepository;
  /** The routes of the tenant's own Stripe accounts (spec issues/2026-12-23-stripe-connector, spec-01); never mediated. */
  stripeRepo: StripeRepository;
  /** The open items route (spec issues/2026-12-22-hub-ux, spec-05); never mediated. */
  openItemsRepo: OpenItemsRepository;
  /** The routes of the signed-in person's own record; never mediated. */
  meRepo: MeRepository;
  /** The routes of the people of the account; never mediated. */
  membersRepo: MembersRepository;
  /** The routes of the linked accounts; never mediated. */
  linkedAccountsRepo: LinkedAccountsRepository;
  inboxNotesRepo: InboxNotesRepository;
  storeAdminRepo: StoreAdminRepository;
  /** The chart admin API; built from the API client when absent. */
  chartAdminRepo?: ChartAdminRepository;
  /** The ledger admin API; built from the API client when absent. */
  ledgerAdminRepo?: LedgerAdminRepository;
  /** The file store admin API. */
  siteFilesRepo?: SiteFilesRepository;
  /** The list of a site's feeds. */
  siteFeedsRepo: ISiteFeedsRepository;
  /** The agents of a site that people can talk with. */
  siteAgentsRepo: ISiteAgentsRepository;
  /** The case API, and the way a file gets on a case; never mediated. */
  caseChain: CaseChainDependencies;
  siteVersionsRepo: SiteVersionsRepository;
  siteWorkflowsRepo: SiteWorkflowsRepository;
  /** The node client's transfer of a file from or to disk; absent on the browser client. */
  siteFileTransfer?: ISiteFileTransfer;
  siteEnvironmentRepo: SiteEnvironmentRepository;
  cloudApiDeploysRepo: CloudApiDeploysRepository;
  projectDeploymentsRepo: ProjectDeploymentsRepository;
  siteTaskErrorRepo: SiteTaskErrorRepository;
  siteUserPoolRepo: SiteUserPoolRepository;
}

export class WaldeAdmin extends Future<never, never> {
  private config: WaldeAdminConfig;

  constructor(config: WaldeAdminConfig) {
    super({ parent: undefined as never });
    this.config = config;
  }

  credentials(): CredentialsFuture {
    return new CredentialsFuture({ parent: this });
  }

  sites(): SitesFuture {
    return new SitesFuture({ parent: this, sitesRepo: this.config.sitesRepo });
  }

  site(params: { id: string }): SiteFuture {
    return new SiteFuture({ parent: this, sitesRepo: this.config.sitesRepo, siteId: params.id });
  }

  projects(): ProjectsFuture {
    return new ProjectsFuture({ parent: this, projectsRepo: this.config.projectsRepo });
  }

  project(params: { id: string }): ProjectFuture {
    return new ProjectFuture({
      parent: this,
      projectsRepo: this.config.projectsRepo,
      projectId: params.id,
      deploymentsRepo: this.config.projectDeploymentsRepo,
      githubRepo: this.config.githubRepo,
      whatsappRepo: this.config.whatsappRepo,
      stripeRepo: this.config.stripeRepo,
    });
  }

  briefs(): BriefsFuture {
    return new BriefsFuture({ parent: this, briefRepo: this.config.briefRepo });
  }

  brief(params: { id: string }): BriefFuture {
    return new BriefFuture({ parent: this, briefRepo: this.config.briefRepo, briefId: params.id });
  }

  estimates(): EstimatesFuture {
    return new EstimatesFuture({ parent: this, estimateRepo: this.config.estimateRepo });
  }

  estimate(params: { id: string }): EstimateFuture {
    return new EstimateFuture({ parent: this, estimateRepo: this.config.estimateRepo, estimateId: params.id });
  }

  /**
   * The shares collection future (the shareable-links spec): the whole
   * share surface — `create`, `get`, `revoke` — one operation future
   * per endpoint op. There is no bound per-slug future, and the futures
   * are never mediated.
   */
  shares(): SharesFuture {
    return new SharesFuture({ parent: this, shareRepo: this.config.shareRepo });
  }

  knowledgeBase(params: { projectId: string }): KnowledgeBaseFuture {
    return new KnowledgeBaseFuture({
      parent: this,
      knowledgeBaseRepo: this.config.knowledgeBaseRepo,
      projectId: params.projectId,
    });
  }

  formats(params: { projectId: string }): FormatsFuture {
    return new FormatsFuture({
      parent: this,
      formatsRepo: this.config.formatsRepo,
      projectId: params.projectId,
    });
  }

  /** Every conversation as a list, or with an argument one page of them, `{ chats, cursor }`. */
  chats(): ChatsFuture;
  chats(input: ListPageInput): ChatsPageFuture;
  chats(input?: ListPageInput): ChatsFuture | ChatsPageFuture {
    if (input !== undefined) {
      return new ChatsPageFuture({ chatSessionRepo: this.config.chatSessionRepo, input });
    }
    return new ChatsFuture({ parent: this, chatSessionRepo: this.config.chatSessionRepo });
  }

  /**
   * The agent-facing conversations read (spec
   * issues/2026-10-25-channels-telegram): `conversations().list({ limit,
   * query })` — the chain the container's `conversation_list` and
   * `conversation_search` tools ride.
   */
  conversations(): ConversationsFuture {
    return new ConversationsFuture({ parent: this, conversationsRepo: this.config.conversationsRepo });
  }

  /**
   * The container-facing context surface (spec
   * `issues/2026-11-01-chat-context-04-context-acquisition`):
   * `conversationResources().list()` and
   * `conversationResources().add({ type, id })` — the chain the
   * container's `conversation_add_resource` tool rides.
   */
  conversationResources(): ConversationResourcesFuture {
    return new ConversationResourcesFuture({
      parent: this,
      conversationResourcesRepo: this.config.conversationResourcesRepo,
    });
  }

  /**
   * The ambient tenant scope root (spec
   * issues/2026-10-25-agent-session-context): `tenant().profile()` and
   * `tenant().user().profile()` — the nested profile surfaces over the
   * profile-operations endpoint. The scope future is pure navigation,
   * credential-resolved with no identifier, and refuses direct resolution
   * the way `WaldeAdmin` itself does.
   */
  tenant(): TenantFuture {
    return new TenantFuture({ parent: this, profileRepo: this.config.profileRepo });
  }

  /**
   * The flat session-context boot read (spec
   * issues/2026-10-25-agent-session-context):
   * `sessionContext().get().resolve()` — the conversation-scoped aggregate
   * that spans tenant and user, nesting under neither.
   */
  sessionContext(): SessionContextFuture {
    return new SessionContextFuture({ parent: this, sessionContextRepo: this.config.sessionContextRepo });
  }

  /**
   * The usage subject (spec issues/2026-11-14-plan-included-usage):
   * `usage().summary().resolve()` — the wallet state of the current
   * billing period — and `usage().breakdown({ fromDt, toDt }).resolve()`
   * — the statement of a day range. Never mediated: usage is live wallet
   * state, so the reads always go to the network.
   */
  usage(): UsageFuture {
    return new UsageFuture({ parent: this, usageRepo: this.config.usageRepo });
  }

  /**
   * The billing subject (spec issues/2026-12-19-stripe-billing, spec-02):
   * the plan, credits, card, details, and invoices of the
   * tenant. Never mediated: billing is live state.
   */
  billing(): BillingFuture {
    return new BillingFuture({
      billingRepo: this.config.billingRepo,
      autoTopUpRepo: this.config.autoTopUpRepo,
      billingStandingRepo: this.config.billingStandingRepo,
    });
  }

  /**
   * The GitHub subject (spec issues/2026-12-18-github-integration,
   * spec-02): the install and authorize URLs, GitHub's return, the
   * caller's authorization, and the tenant's installations and their
   * repositories. Never mediated.
   */
  github(): GitHubFuture {
    return new GitHubFuture({ githubRepo: this.config.githubRepo });
  }

  /** The tenant's own WhatsApp numbers: `signup`, `numbers`, `number({ id })`. */
  whatsapp(): WhatsAppFuture {
    return new WhatsAppFuture({ whatsappRepo: this.config.whatsappRepo });
  }

  /** The tenant's own Stripe accounts: `connections`, `connection({ id })`. */
  stripe(): StripeFuture {
    return new StripeFuture({ stripeRepo: this.config.stripeRepo });
  }

  /**
   * What waits for a person across the tenant's projects (spec
   * issues/2026-12-22-hub-ux, spec-05): `openItems().list()`, newest first,
   * of the projects that the person sees. Never mediated.
   */
  openItems(): OpenItemsFuture {
    return new OpenItemsFuture({ openItemsRepo: this.config.openItemsRepo });
  }

  /** The signed-in person's own record: `me()` reads it, `me().setName({ firstName, lastName })` changes it, and `me().access()` says what they may do. Never mediated. */
  me(): MeFuture {
    return new MeFuture({ meRepo: this.config.meRepo });
  }

  /** The people of the account: `members().list()` and `members().invite({ email, access })`. Never mediated. */
  members(): MembersFuture {
    return new MembersFuture({ membersRepo: this.config.membersRepo });
  }

  /** One person of the account, by the address that they were invited under: what they may do, their invitation, and their removal. Never mediated. */
  member({ email }: { readonly email: string }): MemberFuture {
    return new MemberFuture({ membersRepo: this.config.membersRepo, email });
  }

  /**
   * The accounts on WhatsApp and Telegram that are linked to the people of the
   * business: `linkedAccounts().list()`. Never mediated.
   */
  linkedAccounts(): LinkedAccountsFuture {
    return new LinkedAccountsFuture({ linkedAccountsRepo: this.config.linkedAccountsRepo });
  }

  /** One of them: `linkedAccount(...).setDefaultAgent({ projectId, profile, policy })` and `.removeDefaultAgent()`. Never mediated. */
  linkedAccount(account: LinkedAccountKey): LinkedAccountFuture {
    return new LinkedAccountFuture({ linkedAccountsRepo: this.config.linkedAccountsRepo, account });
  }

  /** The caller's own notes: `inbox().notes({ limit, cursor, query })` and `inbox().note({ id })`. Never mediated. */
  inbox(): InboxFuture {
    return new InboxFuture({ inboxNotesRepo: this.config.inboxNotesRepo });
  }

  /**
   * Whether agents can run for the caller's tenant (spec
   * issues/2026-12-19-stripe-billing, spec-04): `paused` while the agents
   * capability is off, `needs-credits` below the largest initial hold.
   * Every tenant user may read it; never mediated.
   */
  agentAvailability(): AgentAvailabilityFuture {
    return new AgentAvailabilityFuture({ billingStandingRepo: this.config.billingStandingRepo });
  }

  chat(params: { chatId: string }): ChatFuture {
    return new ChatFuture({ parent: this, chatSessionRepo: this.config.chatSessionRepo, chatId: params.chatId });
  }

  /** Voice calls between the signed-in person and an agent, where they are switched on. */
  calls(): CallsFuture {
    return new CallsFuture({ voiceCallsRepo: this.config.voiceCallsRepo });
  }

  call({ id }: { id: string }): CallFuture {
    return new CallFuture({ voiceCallsRepo: this.config.voiceCallsRepo, callId: id });
  }

  workspace(): WorkspaceFuture {
    if (!this.config.workspaceConfigRepo) {
      throw new WaldeConfigurationError('WorkspaceConfigRepo not configured. Use WaldeFactory.create() to get a properly configured instance.');
    }
    const scaffoldingRepo = new FileSystemScaffoldingRepo();
    const initWorkspace = new InitWorkspace(this.config.workspaceConfigRepo, scaffoldingRepo);
    const createProjectWorkspace = new CreateProjectWorkspace(this.config.workspaceConfigRepo);
    return new WorkspaceFuture({ parent: this, initWorkspace, createProjectWorkspace });
  }

  api(): ApiFuture {
    if (!this.config.backendCommunication) {
      throw new WaldeConfigurationError('BackendCommunication not configured. Use WaldeFactory.create() to get a properly configured instance.');
    }
    return new ApiFuture({ parent: this, backendCommunication: this.config.backendCommunication });
  }

  ws(): WebSocketFuture {
    return new WebSocketFuture({
      parent: this,
      wsEndpoint: this.config.wsEndpoint,
      tokenProvider: this.config.tokenProvider,
      webSocketClientFactory: this.config.webSocketClientFactory,
    });
  }

  async resolve(): Promise<Result<never, any>> {
    throw new WaldeUsageError('WaldeAdmin is not directly resolvable');
  }

  getConfig(): WaldeAdminConfig {
    return this.config;
  }

  get uiUploadCredentialsRepo(): UiUploadCredentialsRepo {
    return this.config.uiUploadCredentialsRepo;
  }

  get s3FilesRepoFactory(): S3FilesRepoFactory {
    return this.config.s3FilesRepoFactory;
  }

  get assetUploadCredentialsRepo(): AssetUploadCredentialsRepo {
    return this.config.assetUploadCredentialsRepo;
  }

  get s3AssetFilesRepoFactory(): AssetS3FilesRepoFactory {
    return this.config.s3AssetFilesRepoFactory;
  }

  get cacheInvalidationRepo(): CacheInvalidationRepo {
    return this.config.cacheInvalidationRepo;
  }

  get contentRepo(): ContentRepo {
    return this.config.contentRepo;
  }

  get assetEventRepo(): IAssetEventRepo {
    return this.config.assetEventRepo;
  }

  get storeAdminRepo(): StoreAdminRepository {
    return this.config.storeAdminRepo;
  }

  get ledgerAdminRepo(): LedgerAdminRepository {
    if (!this.config.ledgerAdminRepo) {
      throw new WaldeConfigurationError('LedgerAdminRepository not configured on WaldeAdmin');
    }
    return this.config.ledgerAdminRepo;
  }

  get siteFilesRepo(): SiteFilesRepository {
    if (!this.config.siteFilesRepo) {
      throw new WaldeConfigurationError('SiteFilesRepository not configured on WaldeAdmin');
    }
    return this.config.siteFilesRepo;
  }

  get siteFeedsRepo(): ISiteFeedsRepository {
    return this.config.siteFeedsRepo;
  }

  get siteAgentsRepo(): ISiteAgentsRepository {
    return this.config.siteAgentsRepo;
  }

  get siteVersionsRepo(): SiteVersionsRepository {
    return this.config.siteVersionsRepo;
  }

  get siteWorkflowsRepo(): SiteWorkflowsRepository {
    return this.config.siteWorkflowsRepo;
  }

  get caseChain(): CaseChainDependencies {
    return this.config.caseChain;
  }

  /** The transfer of a file from or to disk, or `null` on the browser client. */
  get siteFileTransfer(): ISiteFileTransfer | null {
    return this.config.siteFileTransfer ?? null;
  }

  get chartAdminRepo(): ChartAdminRepository {
    if (!this.config.chartAdminRepo) {
      throw new WaldeConfigurationError('ChartAdminRepository not configured on WaldeAdmin');
    }
    return this.config.chartAdminRepo;
  }

  get siteEnvironmentRepo(): SiteEnvironmentRepository {
    return this.config.siteEnvironmentRepo;
  }

  get cloudApiDeploysRepo(): CloudApiDeploysRepository {
    return this.config.cloudApiDeploysRepo;
  }

  get siteTaskErrorRepo(): SiteTaskErrorRepository {
    return this.config.siteTaskErrorRepo;
  }

  get siteUserPoolRepo(): SiteUserPoolRepository {
    return this.config.siteUserPoolRepo;
  }
}
