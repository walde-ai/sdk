// Browser admin entry point
export { BrowserWebSocketClientFactory } from './sdk/infra/adapters/browser-web-socket-client-factory';
export type { IWebSocketClientFactory } from './sdk/domain/ports/in/web-socket-client-factory';
export type { IWebSocketClient } from './sdk/domain/ports/in/web-socket-client';

// Browser-safe Cognito token refresh — see the browser entry's note.
export { BrowserCognitoTokenRefreshProvider } from './sdk/infra/adapters/browser-cognito-token-refresh-provider';
export type { TokenRefreshProvider } from './sdk/domain/ports/out/token-refresh-provider';
export { DefaultTokenProvider } from './sdk/infra/adapters/default-token-provider';

export { MakeWaldeAdmin } from './sdk/make-walde-admin-browser';
export type { WaldeAdminBrowserConfigInput } from './sdk/make-walde-admin-browser';
export { WaldeAdminBrowser as WaldeAdmin } from './sdk/infra/futures/walde-admin-browser';
export type { WaldeAdminConfigData } from './sdk/domain/entities/walde-admin-config';

// Brief mockup + asset types — returned by WaldeAdmin.brief({ id }).mockup({ name, version })
export type { Mockup, MockupState, BriefAsset, BriefEventType } from './sdk/domain/entities/brief';
export { MockupHtmlFuture } from './sdk/infra/futures/mockup-html-future';
export { AssetBytesFuture } from './sdk/infra/futures/asset-bytes-future';

// Asset previews — the derived renditions of a PDF asset and the public asset
// manifest that describes them (spec issues/2026-12-03-pdf-preview-auto-generation).
// The browser admin's site future has no asset chain; the types are exported
// so a consumer of this entry can name what the frontend chain answers. Types only.
export type { AssetPreview, AssetPreviews, AssetPreviewBox, AssetKeySource } from './sdk/domain/entities/asset-preview';
export type { AssetManifest, AssetManifestEntry, AssetPreviewState, AssetPreviewReason, AssetPreviewRendition } from './sdk/domain/entities/asset-manifest';
export type { AssetManifestFuture } from './sdk/infra/futures/asset-manifest-future';
export type { AssetPreviewFuture, AssetPreviewsFuture } from './sdk/infra/futures/asset-preview-future';
export type { FrontendAssetFuture } from './sdk/infra/futures/frontend-asset-future';

// Formats — the project-scoped formats resource on the browser admin
export { FormatsFuture } from './sdk/infra/futures/formats-future';
export type { FormatDefinition, FieldDefinition } from './sdk/domain/entities/format-definition';

// Mediation — reconstructing and executing commands outside the page (e.g.
// inside a service worker), plus the pieces a mediation host needs to build
// its own SDK dependency graph
export { hydrateCommand, UnknownCommandOperationError } from './sdk/infra/futures/hydrate-command';
export type { HydratedFuture, MediationGraph } from './sdk/infra/futures/hydrate-command';
export { AdminHttpClient } from './sdk/infra/adapters/admin-http-client';
export { ApiClient } from './sdk/infra/adapters/api-client';
export { HttpChatSessionRepository } from './sdk/infra/adapters/repositories/http-chat-session-repo';
export { HttpProjectRepository } from './sdk/infra/adapters/repositories/http-project-repo';
export { HttpBriefRepository } from './sdk/infra/adapters/repositories/http-brief-repo';
export { HttpEstimateRepository } from './sdk/infra/adapters/repositories/http-estimate-repo';
export { HttpFormatRepository } from './sdk/infra/adapters/repositories/http-format-repo';
export { HttpContentRepo } from './sdk/infra/adapters/http/http-content-repo';
export { HttpSiteRepository } from './sdk/infra/adapters/repositories/http-site-repo';
export type { TokenProvider } from './sdk/domain/ports/in/token-provider';
export type { FutureMediator } from './sdk/domain/ports/out/future-mediator';
export type { FetchImplementation } from './sdk/infra/adapters/http-request-handler';

// Chat session DTOs — the mediable reads' result types
export type { ChatSessionSummary } from './sdk/domain/entities/chat-session-summary';
export type { ChatSessionDetail, ChatWorkflowRequest } from './sdk/domain/entities/chat-session-detail';
export type { WorkflowRequestAnswer, WorkflowRequestAnswerOutcome } from './sdk/domain/entities/workflow-request-answer';

// Workspace mediation — the spec-02 mediable reads' futures, result types,
// and the site DTO codec (the one mediable value that does not
// structured-clone losslessly)
export { SiteContentsFuture, SiteContentsListFuture } from './sdk/infra/futures/site-contents-future';
export type { SiteContentRow } from './sdk/infra/futures/site-contents-future';
export { toSiteDto, fromSiteDto } from './sdk/domain/entities/site-dto';
export type { SiteDto, SiteUrlDto, SiteLocaleDto } from './sdk/domain/entities/site-dto';
export { Site } from './sdk/domain/entities/site';
export { LOCALE_CATALOGUE, LOCALE_CODES, isLocale, localeLabel, findLocaleEntry } from './sdk/domain/entities/locale-catalogue';
export type { LocaleEntry, Locale } from './sdk/domain/entities/locale-catalogue';
export { Brief } from './sdk/domain/entities/brief';
export type { BriefEnvelope, BriefState } from './sdk/domain/entities/brief';
export { Project } from './sdk/domain/entities/project';
export type { ProjectStage, ProjectState } from './sdk/domain/entities/project';
export type { UserConversationSummary, ConversationsListInput } from './sdk/domain/entities/user-conversation-summary';

// Usage — the tenant's wallet and statement reads on the browser admin
// (spec issues/2026-11-14-plan-included-usage); the reads are never
// mediated, so no usage repository joins the mediation graph's exports
export { RunUsageFuture, UsageFuture, UsageSummaryFuture, UsageBreakdownFuture } from './sdk/infra/futures/usage-future';
export type {
  UsageAllowances,
  UsageAllowanceBasis,
  UsageAllowanceItem,
  UsageSummary,
  UsagePlatformCategory,
  UsageQuantities,
  UsageAgentLine,
  UsageProjectItem,
  UsageProjectLine,
  UsageWorkflowLine,
  UsageBreakdown,
  UsageBreakdownInput,
} from './sdk/domain/entities/usage';
export type { RunDayUsage, RunModelUsage, RunUsage, RunUsagePage, RunUsageQuery } from './sdk/domain/entities/run-usage';

// Task error lookup — admin site task error futures and types (never mediated)
export type { SiteTaskError } from './sdk/domain/entities/site-task-error';
export { TASK_ERROR_ID_PATTERN } from './sdk/domain/entities/site-task-error';
export { SiteTaskErrorsFuture } from './sdk/infra/futures/site-task-errors-future';
export { SiteTaskErrorFindFuture } from './sdk/infra/futures/site-task-error-find-future';

// The people of the account and what each may do (never mediated)
export { PROJECT_PERMISSIONS, ACCOUNT_PERMISSIONS, PROJECT_ROLES } from './sdk/domain/entities/member-permissions';
export type { ProjectPermission, AccountPermission, ProjectRole } from './sdk/domain/entities/member-permissions';
export type { Member, InvitedMember, MemberInvitation, MemberAccess, MemberAccessInput, AccessLine, AccessLineInput } from './sdk/domain/entities/member';
export { OwnAccess } from './sdk/domain/entities/own-access';
export { MembersFuture } from './sdk/infra/futures/members-future';
export { MemberFuture, MemberProjectFuture, MemberEveryProjectFuture, MemberAccountFuture, MemberOperationFuture } from './sdk/infra/futures/member-future';
export { WaldeMemberError, WALDE_MEMBER_ERROR_REASONS, isWaldeMemberErrorReason } from './sdk/domain/errors/walde-member-error';
export type { WaldeMemberErrorReason } from './sdk/domain/errors/walde-member-error';
export type { StatedAccess, StatedAccessLine } from './sdk/domain/ports/out/members-repository';

// Store browser — admin site store futures and types (never mediated)
export type { SiteStoreSummary, SiteStoreIndexSummary, SiteStoreIndexStatus, SiteStorePage, SiteStoreDocument } from './sdk/domain/entities/site-store';
export { SiteStoresFuture } from './sdk/infra/futures/site-stores-future';
// File stores, part 3 (spec issues/2026-12-18-file-storage spec-03): the admin chains.
export { SiteFilesFuture } from './sdk/infra/futures/site-files-future';
export { SiteFileStoreFuture, SiteFilesListFuture, SiteFileOperationFuture } from './sdk/infra/futures/site-file-store-future';
export type { SiteFileStore } from './sdk/domain/entities/site-file-store';
export type { SiteFileDownload } from './sdk/domain/interactors/site-files/download-site-file';
export type { SiteFilesRepository } from './sdk/domain/ports/out/site-files-repository';
export type { ISiteFileTransfer } from './sdk/domain/ports/out/site-file-transfer';
export { HttpSiteFilesRepository } from './sdk/infra/adapters/repositories/http-site-files-repo';
// The list of a site's feeds (spec issues/2026-12-22-walde-reactivity spec-03).
export { SiteFeedsFuture, SiteFeedsListFuture } from './sdk/infra/futures/site-feeds-future';
export type { SiteFeed } from './sdk/domain/entities/site-feed';
export type { ISiteFeedsRepository } from './sdk/domain/ports/out/site-feeds-repository';
export { HttpSiteFeedsRepository } from './sdk/infra/adapters/repositories/http-site-feeds-repo';
// The agents of a site that people can talk with.
export type { ConversationAgentInfo, ConversationRunInfo } from './sdk/domain/entities/conversation-agent';
export { SiteAgentsFuture, SiteAgentsListFuture, SiteAgentsOfferFuture } from './sdk/infra/futures/site-agents-future';
export type { SiteAgent, SiteAgentsOffer } from './sdk/domain/entities/site-agent';
export type { ISiteAgentsRepository } from './sdk/domain/ports/out/site-agents-repository';
export { HttpSiteAgentsRepository } from './sdk/infra/adapters/repositories/http-site-agents-repo';
// Cases (never mediated): the chains of `site({ id }).cases()` and `.case(...)`, their answers and their refusals.
export { SiteCasesFuture } from './sdk/infra/futures/site-cases-future';
export { SiteCaseFuture } from './sdk/infra/futures/site-case-future';
export type { CaseChainDependencies } from './sdk/infra/futures/site-case-future';
export { CaseExecutionFuture } from './sdk/infra/futures/case-execution-future';
export { CaseOperationFuture } from './sdk/infra/futures/case-operation-future';
export { WaldeCaseError, CASE_ERROR_REASONS, isWaldeCaseErrorReason } from './sdk/domain/errors/walde-case-error';
export type { WaldeCaseErrorReason } from './sdk/domain/errors/walde-case-error';
export { WaldeWorkflowError, WORKFLOW_ERROR_REASONS, isWaldeWorkflowErrorReason } from './sdk/domain/errors/walde-workflow-error';
export type { WaldeWorkflowErrorReason, WaldeWorkflowIssue } from './sdk/domain/errors/walde-workflow-error';
export type {
  CaseAssignee,
  CasePerson,
  CaseRequester,
  CaseResolution,
  CaseStatus,
  CaseUser,
  WaldeCase,
  WaldeCaseWorkflow,
} from './sdk/domain/entities/case/walde-case';
export type { CaseAuthor, CaseChannel, WaldeCaseEvent } from './sdk/domain/entities/case/walde-case-event';
export type { CaseFileSource, DownloadedCaseFile, OpenedCaseFile, WaldeCaseFile } from './sdk/domain/entities/case/walde-case-file';
export type {
  CaseConnectorCallReference,
  WaldeCaseConnectorCall,
  WaldeCaseConnectorCallDetails,
  WaldeCaseConnectorCallOutcome,
  WaldeCaseConnectorCallText,
} from './sdk/domain/entities/case/walde-case-connector-call';
export type { WaldeCaseTranscriptEntry, WaldeCaseTranscriptPage } from './sdk/domain/entities/case/walde-case-transcript';
export type {
  CaseRunOperation,
  WaldeCaseAttempt,
  WaldeCaseCost,
  WaldeCaseDroppedPost,
  WaldeCaseExecution,
  WaldeCaseQuestion,
  WaldeCaseRequest,
  WaldeCaseState,
  WaldeCaseTransition,
} from './sdk/domain/entities/case/walde-case-execution';
export type { WaldeCaseEventPage, WaldeCasePage } from './sdk/domain/entities/case/walde-case-page';
export type { CaseParams } from './sdk/domain/entities/case/case-address';
export type { StartedExecution, StartExecutionOnNewCaseParams, StartExecutionParams } from './sdk/domain/entities/case/started-execution';
export type {
  CaseCommentParams,
  CaseDetailChange,
  CaseEventsParams,
  CaseListParams,
  CaseMoveParams,
  CasePageParams,
  CasePauseParams,
  CasePayloadParams,
  CaseTranscriptParams,
  CaseResolutionParams,
  CaseRestoreParams,
  CaseRunParams,
  CaseStatusParams,
} from './sdk/domain/entities/case/case-operations';
export type { BlockedExecution, BlockedExecutionsParams, CaseOfExecution, ReleaseBlockedParams, ReleasedExecution } from './sdk/domain/entities/case/blocked-execution';
export type { SiteVersionRef } from './sdk/domain/entities/case/site-version';
// The workflow API (never mediated): the chains of `site({ id }).workflows()` and `.workflow({ name })`, and their answers.
export { SiteWorkflowsFuture } from './sdk/infra/futures/site-workflows-future';
export { SiteWorkflowFuture } from './sdk/infra/futures/site-workflow-future';
export type { SiteWorkflowPlace } from './sdk/infra/futures/site-workflow-future';
export type { SiteWorkflowsRepository } from './sdk/domain/ports/out/site-workflows-repository';
export { HttpSiteWorkflowsRepository } from './sdk/infra/adapters/repositories/http-site-workflows-repo';
export type {
  WaldeCountedRuns,
  WaldeRunFigures,
  WaldeStepFigures,
  WaldeWorkflowChanges,
  WaldeWorkflowStepChange,
  WaldeWorkflowStepDifference,
  WaldeWorkflowSummary,
  WaldeWorkflowVersionSummary,
} from './sdk/domain/entities/workflow/walde-workflow-summary';
export type {
  WaldeWorkflowDefinition,
  WaldeWorkflowDefinitionStep,
  WaldeWorkflowStepAgent,
  WaldeWorkflowStepTask,
  WaldeWorkflowVersionDefinition,
} from './sdk/domain/entities/workflow/walde-workflow-definition';
export type { WaldeWorkflowRun, WaldeWorkflowRunCase, WaldeWorkflowRunGroup, WaldeWorkflowRunStep } from './sdk/domain/entities/workflow/walde-workflow-run';
export type { WorkflowOperations, WorkflowPageParams, WorkflowRunsParams, WorkflowVersionParams } from './sdk/domain/entities/workflow/workflow-operations';
export type { CaseAdminRepository } from './sdk/domain/ports/out/case-admin-repository';
export { HttpCaseAdminRepository } from './sdk/infra/adapters/repositories/http-case-admin-repo';
export { SiteStoresListFuture } from './sdk/infra/futures/site-stores-list-future';
export { SiteStoreFuture } from './sdk/infra/futures/site-store-future';
export { SiteStoreScanFuture } from './sdk/infra/futures/site-store-scan-future';
export { SiteStorePutFuture } from './sdk/infra/futures/site-store-put-future';
export { SiteStoreItemFuture } from './sdk/infra/futures/site-store-item-future';
export { SiteStoreItemGetFuture } from './sdk/infra/futures/site-store-item-get-future';
export { SiteStoreItemDeleteFuture } from './sdk/infra/futures/site-store-item-delete-future';
// Charts of accounts — admin chart futures and types (never mediated)
export type { WaldeChartSummary, WaldeAccount, WaldeAccountInput, WaldeAccountCreateResult, WaldeAccountPage } from './sdk/domain/entities/chart/account';
export { WaldeChartError } from './sdk/domain/errors/walde-chart-error';
export type { WaldeChartErrorReason } from './sdk/domain/errors/walde-chart-error';
export {
  SiteChartsFuture,
  SiteChartFuture,
  SiteChartBookFuture,
  SiteAccountFuture,
  SiteAccountPropertiesFuture,
  SiteAccountListFuture,
  SiteChartOperationFuture,
} from './sdk/infra/futures/site-charts-future';
// Ledgers — admin ledger futures and types (never mediated)
export type {
  WaldeLedgerLine,
  WaldeLedgerEntry,
  WaldeLedgerLineInput,
  WaldeLedgerEntryInput,
  WaldeLedgerReverseInput,
  WaldeLedgerPostResult,
  WaldeLedgerEntryPage,
  WaldeLedgerBook,
  WaldeLedgerBookPage,
  WaldeLedgerLineRecord,
  WaldeLedgerLinePage,
  WaldeLedgerSummary,
} from './sdk/domain/entities/ledger/ledger-entry';
export type { WaldeLedgerBalance, WaldeTrialBalance, WaldeTrialBalanceGroup, WaldeTrialBalanceGroupTotals } from './sdk/domain/entities/ledger/signed-balance';
export type { WaldeLedgerAudit, WaldeLedgerAuditDiscrepancy } from './sdk/domain/entities/ledger/ledger-wire';
export { WaldeLedgerError, WALDE_LEDGER_ERROR_REASONS } from './sdk/domain/errors/walde-ledger-error';
export type { WaldeLedgerErrorReason } from './sdk/domain/errors/walde-ledger-error';
export {
  SiteLedgersFuture,
  SiteLedgerFuture,
  SiteLedgerBookFuture,
  SiteLedgerBooksFuture,
  SiteLedgerAuditFuture,
} from './sdk/infra/futures/site-ledgers-future';
export { LedgerFuture, LedgerBookFuture, LedgerEntriesFuture, LedgerBooksFuture, LedgerOperationFuture, LedgerPageFuture, LedgerRangeFuture } from './sdk/infra/futures/ledger-future';

// Cloud code deploys — the site's deploy list and status (never mediated)
export type {
  CloudDeployState,
  CloudDeployPlatformState,
  CloudDeployStatus,
  CloudDeploySummary,
} from './sdk/domain/entities/cloud-deploy-status';
export type { CloudDeployChanges } from './sdk/domain/entities/cloud-deploy-changes';
export { SiteDeploysFuture } from './sdk/infra/futures/site-deploys-future';
export { SiteDeploysListFuture } from './sdk/infra/futures/site-deploys-list-future';
export { SiteDeployFuture } from './sdk/infra/futures/site-deploy-future';
export { SiteDeployStatusFuture } from './sdk/infra/futures/site-deploy-status-future';

// Deploy history — a project's changes and its stages' deployments (never mediated)
export type {
  ProjectChange,
  ProjectChangesPage,
  ChangeDeployment,
  ChangeDeploymentInProgress,
  ChangeDeploymentCompleted,
  ChangeDeploymentFailed,
} from './sdk/domain/entities/project-change';
export type {
  StageDeployment,
  StageDeploymentState,
  StageDeploymentInProgress,
  StageDeploymentCompleted,
  StageDeploymentFailed,
  StageDeploymentsPage,
  StageDeploymentTrigger,
  StageDeploymentUi,
  StageDeploymentFailureReason,
} from './sdk/domain/entities/stage-deployment';
export { ProjectChangesFuture, ProjectChangesListFuture } from './sdk/infra/futures/project-changes-future';
export { ProjectChangeFuture, ProjectChangeGetFuture } from './sdk/infra/futures/project-change-future';
export { ProjectStageFuture } from './sdk/infra/futures/project-stage-future';
export { StageDeployFuture } from './sdk/infra/futures/stage-deploy-future';
export { StageDeploymentFuture, StageDeploymentStatusFuture } from './sdk/infra/futures/stage-deployment-future';
export { StageDeploymentsFuture, StageDeploymentsListFuture } from './sdk/infra/futures/stage-deployments-future';
export type { ProjectStageAccessor } from './sdk/infra/futures/project-future';
export { WaldeDeployError } from './sdk/domain/errors/walde-deploy-error';
export type { WaldeDeployErrorDetails, WaldeDeployOutcome } from './sdk/domain/errors/walde-deploy-error';

// Site environment — admin site environment futures and types (never mediated)
export type {
  SiteEnvironment,
  SiteEnvironmentEntry,
  SiteEnvironmentVariable,
  SiteEnvironmentSecret,
  SiteEnvironmentPropagation,
  SiteEnvironmentPropagationState,
  SiteEnvironmentSize,
  UnconfiguredRequiredEntry,
} from './sdk/domain/entities/site-environment';
export { unconfiguredRequiredEntriesOf } from './sdk/domain/entities/site-environment';
export {
  SiteEnvironmentFuture,
  SiteEnvironmentVariableFuture,
  SiteEnvironmentSecretFuture,
  GetSiteEnvironmentFuture,
  GetSiteEnvironmentVariableFuture,
  GetSiteEnvironmentSecretFuture,
  SetSiteEnvironmentValueFuture,
  DeleteSiteEnvironmentValueFuture,
  PropagateSiteEnvironmentFuture,
  ReadySiteEnvironmentFuture,
  RotateSiteSecretKeyFuture,
} from './sdk/infra/futures/site-environment-future';

// Billing — the customer billing chain admin.billing() (spec issues/2026-12-19-stripe-billing, spec-02); never mediated
export type {
  BillingCustomerType,
  BillingTaxIdType,
  BillingTaxIdStatus,
  BillingAddress,
  BillingTaxId,
  BillingDetails,
  BillingDetailsInput,
  BillingTaxIdCheckInput,
  BillingTaxIdCheckStatus,
  BillingAllowance,
  BillingPlanRef,
  BillingCatalogPlan,
  BillingManagedBy,
  BillingPlan,
  BillingScheduledChange,
  BillingRenewal,
  BillingPaymentMethod,
  BillingStatus,
  BillingCreditOffer,
  BillingCountry,
  BillingCatalog,
  BillingQuoteKind,
  BillingQuoteInput,
  BillingQuoteLine,
  BillingTaxTreatment,
  BillingQuoteTax,
  BillingQuote,
  BillingPaymentMethodChoice,
  BillingSubscribeInput,
  BillingPlanChangeInput,
  BillingCreditPurchaseInput,
  BillingPaymentStatus,
  BillingPayment,
  BillingPlanChange,
  BillingSetupIntent,
  BillingPaymentMethodInput,
  BillingInvoiceStatus,
  BillingInvoice,
  BillingInvoicesPage,
  BillingInvoicesInput,
} from './sdk/domain/entities/billing';
export { WaldeWorkflowRequestError } from './sdk/domain/errors/walde-workflow-request-error';
export type { ChatCallLine, ReconnectVoiceCallInput, StartedVoiceCall, StartVoiceCallInput, VoiceCall, VoiceCallDetail, VoiceCallLine, VoiceCallPreparation, VoiceCallTarget } from './sdk/domain/entities/voice-call';
export { WaldeCallError, WALDE_CALL_ERROR_REASONS, isWaldeCallErrorReason } from './sdk/domain/errors/walde-call-error';
export type { WaldeCallErrorReason } from './sdk/domain/errors/walde-call-error';
export { CallFuture, CallOperationFuture, CallsFuture } from './sdk/infra/futures/calls-future';
export type { VoiceCallsRepository } from './sdk/domain/ports/out/voice-calls-repository';
export { HttpVoiceCallsRepository, CALLS_UNSUPPORTED_MESSAGE } from './sdk/infra/adapters/repositories/http-voice-calls-repo';
export { WaldeBillingError, WALDE_BILLING_ERROR_REASONS, isWaldeBillingErrorReason } from './sdk/domain/errors/walde-billing-error';
export type { WaldeBillingErrorReason } from './sdk/domain/errors/walde-billing-error';
export { mintBillingRequestId, BILLING_REQUEST_ID_PATTERN, BILLING_INVOICES_MAX_LIMIT } from './sdk/infra/futures/billing-params';
export { BillingFuture, BillingStatusFuture, BillingCatalogFuture, BillingDetailsFuture, BillingQuoteFuture, BillingPlanFuture, BillingCreditsFuture, BillingPaymentFuture, BillingPaymentMethodFuture, BillingInvoicesFuture, BillingInvoiceFuture, BillingOperationFuture } from './sdk/infra/futures/billing-future';
export type { BillingRepository } from './sdk/domain/ports/out/billing-repository';
export { HttpBillingRepository, BILLING_UNSUPPORTED_MESSAGE, BILLING_FORBIDDEN_MESSAGE } from './sdk/infra/adapters/repositories/http-billing-repo';
export type { AutoTopUp, AutoTopUpState, AutoTopUpSettings, AutoTopUpSettingsInput, AutoTopUpFailureReason } from './sdk/domain/entities/auto-top-up';
export { AutoTopUpFuture, AutoTopUpGetFuture, AutoTopUpSetFuture } from './sdk/infra/futures/auto-top-up-future';
export type { AutoTopUpRepository } from './sdk/domain/ports/out/auto-top-up-repository';
export { HttpAutoTopUpRepository } from './sdk/infra/adapters/repositories/http-auto-top-up-repo';
// Billing spec-04: the standing, the settlement, and agent availability.
export type {
  AgentAvailability,
  AgentAvailabilityState,
  BillingSettlementLine,
  BillingSettlementPayInput,
  BillingSettlementPayment,
  BillingSettlementPreview,
  BillingStage,
  BillingStanding,
  BillingStandingItem,
} from './sdk/domain/entities/billing-standing';
export { BillingStandingFuture } from './sdk/infra/futures/billing-standing-future';
export { BillingSettleFuture, BillingSettlePreviewFuture, BillingSettlePayFuture } from './sdk/infra/futures/billing-settle-future';
export { AgentAvailabilityFuture } from './sdk/infra/futures/agent-availability-future';
export type { BillingStandingRepository } from './sdk/domain/ports/out/billing-standing-repository';
export { HttpBillingStandingRepository } from './sdk/infra/adapters/repositories/http-billing-standing-repo';

// Open items — what waits for a person, admin.openItems().list() (spec issues/2026-12-22-hub-ux, spec-05); never mediated
export type { OpenItem, DeploymentFailedOpenItem, GitHubAttentionOpenItem, GitHubAttentionState, WhatsAppAttentionOpenItem, WhatsAppAttentionReason, StripeAttentionOpenItem } from './sdk/domain/entities/open-item';

// The Inbox — admin.inbox() and the pages of admin.chats({ limit, cursor, query }); never mediated
export type { InboxNote, InboxNoteDetail, InboxNotesPage } from './sdk/domain/entities/inbox-note';
export type { ChatsPage } from './sdk/domain/entities/chats-page';
export type { ListPageInput } from './sdk/domain/entities/list-page';
export { OpenItemsFuture, OpenItemsListFuture } from './sdk/infra/futures/open-items-future';
export type { OpenItemsRepository } from './sdk/domain/ports/out/open-items-repository';
export { HttpOpenItemsRepository } from './sdk/infra/adapters/repositories/http-open-items-repo';

// The devices with notifications — admin.pushDevices(); never mediated
export type { PushDevice, PushDeviceInput, PushEvents, PushSubscriptionInput } from './sdk/domain/entities/push-device';

// GitHub — the result types and the error of admin.github() and project({ id }).github() (spec issues/2026-12-18-github-integration, spec-02); never mediated
export type {
  GitHubAccountType,
  GitHubRepositorySelection,
  GitHubInstallation,
  GitHubSetupAction,
  GitHubAuthorizationInput,
  GitHubAuthorizationCompletion,
  GitHubAuthorization,
  GitHubRepositorySummary,
  GitHubConnectionState,
  GitHubSyncDirection,
  GitHubLastSync,
  GitHubConnectedRepository,
  GitHubConnection,
  GitHubRepositoryChoice,
  GitHubConnectInput,
  GitHubSyncMode,
} from './sdk/domain/entities/github';
export { WaldeGithubError, WALDE_GITHUB_ERROR_REASONS, isWaldeGithubErrorReason } from './sdk/domain/errors/walde-github-error';
export type { WaldeGithubErrorReason } from './sdk/domain/errors/walde-github-error';
export { GitHubFuture, GitHubOperationFuture, GitHubAuthorizationFuture, GitHubInstallationsFuture, GitHubInstallationFuture, GitHubRepositoriesFuture } from './sdk/infra/futures/github-future';
export { ProjectGitHubFuture } from './sdk/infra/futures/project-github-future';
export type { GitHubIntegrationRepository } from './sdk/domain/ports/out/github-integration-repository';
export { HttpGitHubRepository, GITHUB_UNSUPPORTED_MESSAGE } from './sdk/infra/adapters/repositories/http-github-repo';

// The tenant's own WhatsApp numbers — admin.whatsapp(), project({ id }).whatsapp() and stage({ name }).whatsapp() (spec issues/2026-12-23-whatsapp-connector, spec-01); never mediated
export type {
  WhatsAppNumber,
  WhatsAppNumberState,
  WhatsAppNumberProblem,
  WhatsAppNumberQuality,
  WhatsAppStage,
  WhatsAppTemplateReview,
  WhatsAppTemplateStatus,
  WhatsAppSignup,
  WhatsAppConnectInput,
  WhatsAppUseInput,
} from './sdk/domain/entities/whatsapp';
export { formatPhoneNumber } from './sdk/domain/entities/phone-number';
export { WaldeWhatsAppError, WALDE_WHATSAPP_ERROR_REASONS, isWaldeWhatsAppErrorReason } from './sdk/domain/errors/walde-whatsapp-error';
export type { WaldeWhatsAppErrorReason } from './sdk/domain/errors/walde-whatsapp-error';
export { WhatsAppFuture, WhatsAppNumbersFuture, WhatsAppNumberFuture, WhatsAppNumberTemplatesFuture, WhatsAppOperationFuture, ProjectWhatsAppFuture, StageWhatsAppFuture } from './sdk/infra/futures/whatsapp-future';
export type { WhatsAppRepository } from './sdk/domain/ports/out/whatsapp-repository';
export { HttpWhatsAppRepository, WHATSAPP_UNSUPPORTED_MESSAGE } from './sdk/infra/adapters/repositories/http-whatsapp-repo';

// The tenant's own Stripe accounts — admin.stripe(), project({ id }).stripe() and stage({ name }).stripe() (spec issues/2026-12-23-stripe-connector, spec-01); never mediated
export type {
  StripeConnection,
  StripeConnectionMode,
  StripeConnectionProblem,
  StripeConnectionState,
  StripeKeysInput,
  StripeOverview,
  StripeStage,
  StripeUseInput,
} from './sdk/domain/entities/stripe-connection';
export { WaldeStripeError, WALDE_STRIPE_ERROR_REASONS, isWaldeStripeErrorReason } from './sdk/domain/errors/walde-stripe-error';
export type { WaldeStripeErrorReason } from './sdk/domain/errors/walde-stripe-error';
export { StripeFuture, StripeConnectionsFuture, StripeConnectionFuture, StripeOperationFuture, ProjectStripeFuture, StageStripeFuture } from './sdk/infra/futures/stripe-future';
export type { StripeRepository } from './sdk/domain/ports/out/stripe-repository';
export { HttpStripeRepository, STRIPE_UNSUPPORTED_MESSAGE } from './sdk/infra/adapters/repositories/http-stripe-repo';
