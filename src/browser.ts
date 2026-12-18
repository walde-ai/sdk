// Browser consumer exports (no admin / no Cognito dependencies)
export { MakeWalde } from './sdk/make-walde';
export type { WaldeConfig } from './sdk/make-walde';
export type { WaldeFuture } from './sdk/infra/futures/walde-future';

// Tasks — exported from browser.ts because WaldeTask, WaldeApi and
// WaldeApiRegistry have no Node.js dependencies; users extend them in cloud
// code but the classes themselves are safe for any compilation context.
export { WaldeTask } from './sdk/domain/entities/task';
export { WaldeApi } from './sdk/domain/entities/api';
// The grant typing surface a UI compilation may name when it mirrors a
// handler's `this.cloud()` client type (types only; `cloud()` itself refuses
// at run time in a browser bundle).
export { WaldeStore } from './sdk/domain/entities/store';
export type { WaldeStoreClass } from './sdk/domain/entities/store';
export { WaldeUserPool, userPoolUsername } from './sdk/domain/entities/user-pool';
export type {
  WaldeUserPoolClass,
  WaldeUserPoolMfa,
  WaldeUserPoolPasswordPolicy,
  WaldeUserPoolGroupName,
  WaldeUserPoolAttributeValues,
  WaldeUserPoolRegistry,
} from './sdk/domain/entities/user-pool';
export type {
  UserPoolName,
  DefaultUserPoolName,
  DefaultUserPoolClass,
  DefaultUserPoolGroups,
  PoolNameForClass,
  UserPoolGroups,
  UserPoolAttributes,
} from './sdk/domain/entities/user-pool-auth-types';
export type { WaldeUser, WaldeUserPoolParam } from './sdk/domain/entities/auth/walde-user';
export { WaldeAuth } from './sdk/domain/entities/auth-rule';
export type {
  WaldeAuthRule,
  WaldeAuthBranchRule,
  WaldeAuthPoolTarget,
  WaldeAuthPublicRule,
  WaldeAuthOptionalRule,
  WaldeAuthPoolRule,
  WaldeAuthGroupsRule,
  WaldeAuthAllGroupsRule,
  WaldeAuthUsersRule,
  WaldeAuthAnyOfRule,
  WaldeApiUser,
} from './sdk/domain/entities/auth-rule';
export type {
  WaldeSignInOutcome,
  AuthResolvableFuture,
  NewPasswordChallengeFuture,
  MfaCodeChallengeFuture,
  MfaSetupCodeChallengeFuture,
} from './sdk/domain/entities/auth/sign-in-outcome';
export type { AuthFuture } from './sdk/infra/futures/auth-future';
export type {
  AuthUserFuture,
  AuthUserCarrier,
  AuthUserProfileInput,
  AuthUserSignUpResult,
} from './sdk/infra/futures/auth-user-future';
export type {
  AuthSessionFuture,
  ChangePasswordFuture,
  SessionMfaFuture,
  SessionMfaCodeFuture,
} from './sdk/infra/futures/auth-session-future';
export { WaldeUserGroup } from './sdk/domain/entities/user-group';
export { WaldeIdentityProvider } from './sdk/domain/entities/identity-provider';
export type {
  WaldeGoogleIdentityProvider,
  WaldeGoogleIdentityProviderOptions,
  WaldeIdentityProviderDefinition,
  WaldeIdentityProviderKind,
  WaldeIdentityProviderSpec,
} from './sdk/domain/entities/identity-provider';
export type { WaldeUserGroupDefinition } from './sdk/domain/entities/user-group';
export { WaldeUserAttribute } from './sdk/domain/entities/user-attribute';
export type {
  WaldeUserAttributeType,
  WaldeUserAttributeDefinition,
} from './sdk/domain/entities/user-attribute';
export { WaldeGrant } from './sdk/domain/entities/grant/walde-grant';
export type { WaldeAnyGrant } from './sdk/domain/entities/grant/walde-grant';
export type { WaldeStoreGrant, WaldeStoreCapability } from './sdk/domain/entities/store-grant';
export type {
  WaldeUserPoolGrant,
  UserPoolCapability,
  UserPoolOperationName,
  UserPoolOperationSpec,
} from './sdk/domain/entities/user-pool-grant';
export type {
  PoolUser,
  PoolUserSummary,
  PoolUserStatus,
  UserPoolPage,
  UserPoolIdentity,
  UserPoolEmailIdentity,
  UserPoolIdIdentity,
  UserPoolProfile,
  UserPoolProfileAttributes,
  RequiredUserPoolAttributeKeys,
} from './sdk/domain/entities/pool-user';
export type { WaldeCloud, WaldeGrantedCloud, WaldeGrantedStore, WaldeMissingPermission } from './sdk/domain/entities/grant/walde-cloud-types';
export type {
  WaldeStoreOperations,
  WaldeStoreScanOperation,
  WaldeStoreQueryOperation,
  WaldeStoreUpdateOperation,
  WaldeStoreIndexOperations,
  WaldeStoreTransactionOperation,
  WaldeStoreTransactionOperations,
  WaldeStoreTransactionUpdate,
  WaldeStoreTransactionCheck,
  WaldeStoreTransactionFuture,
  StoreCreateOutcome,
  StoreUpdateOutcome,
  StoreTransactionOutcome,
  StoreTransactionReason,
} from './sdk/domain/ports/in/store-operations';
export type { WaldeStoreIndex } from './sdk/domain/entities/store-index';
export type { WaldeStoreCondition, WaldeStoreConditionBuilder, WaldeStoreSortKeyRange } from './sdk/domain/entities/store-condition';
export type { WaldeGrantedTransaction, WaldeGrantedTransactionStore } from './sdk/domain/entities/grant/walde-cloud-types';
export type {
  WaldeUserPoolOperations,
  WaldeGrantedUserPool,
  WaldeGrantedUserPoolUser,
  WaldeGrantedUserPoolUserDraft,
  WaldeGrantedUserPoolUserGroup,
  WaldeGrantedUserPoolGroup,
  WaldeUserPoolListOperation,
  WaldeUserPoolResolvable,
} from './sdk/domain/ports/in/user-pool-operations';
// Charts of accounts — the authoring surface (spec issues/2026-12-17-walde-ledger
// spec-02): a chart is a class extending `WaldeChartOfAccounts` under
// dev/cloud/src/charts, its properties versions are `WaldeStoreVersion`
// classes, and a handler reaches it through `this.cloud().chart(Chart)`.
export { WaldeChartOfAccounts } from './sdk/domain/entities/chart-of-accounts';
export type { WaldeChartOfAccountsClass, WaldeChartPropertiesSetting, ChartProperties } from './sdk/domain/entities/chart-of-accounts';
export type { WaldeChartGrant, WaldeChartCapability } from './sdk/domain/entities/grant/chart-grant';
export type {
  WaldeAccount,
  WaldeAccountInput,
  WaldeAccountCreateResult,
  WaldeAccountPage,
  WaldeAccountType,
  WaldeAccountStatus,
  WaldeNormalBalance,
  WaldeChartSummary,
} from './sdk/domain/entities/chart/account';
export { applyJsonMergePatch } from './sdk/domain/entities/chart/json-merge-patch';
export type { WaldeJsonMergePatch } from './sdk/domain/entities/chart/json-merge-patch';
export type {
  WaldeChartOperations,
  WaldeChartBookOperations,
  WaldeAccountOperations,
  WaldeAccountPropertiesOperations,
  WaldeAccountListOperation,
  WaldeChartResolvable,
} from './sdk/domain/ports/in/chart-operations';
export type { WaldeGrantedChart, WaldeGrantedChartBook, WaldeGrantedAccount } from './sdk/domain/entities/grant/walde-cloud-types';
export { WaldeChartError } from './sdk/domain/errors/walde-chart-error';
export type { WaldeChartErrorReason } from './sdk/domain/errors/walde-chart-error';
export { WaldeChartAccessError } from './sdk/domain/errors/walde-chart-access-error';
// Ledgers — the authoring surface (spec issues/2026-12-17-walde-ledger
// spec-03): a ledger is a class extending `WaldeLedger` under
// dev/cloud/src/ledgers that names its chart.
export { WaldeLedger } from './sdk/domain/entities/ledger';
export type { WaldeLedgerClass } from './sdk/domain/entities/ledger';
export type { WaldeLedgerGrant, WaldeLedgerCapability } from './sdk/domain/entities/grant/ledger-grant';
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
export type {
  WaldeLedgerOperations,
  WaldeLedgerBookOperations,
  WaldeLedgerBooksOperations,
  WaldeLedgerEntriesOperations,
  WaldeLedgerPageOperation,
  WaldeLedgerRangeOperation,
  WaldeLedgerResolvable,
} from './sdk/domain/ports/in/ledger-operations';
export type { WaldeGrantedLedger, WaldeGrantedLedgerBook, WaldeGrantedLedgerEntries } from './sdk/domain/entities/grant/walde-cloud-types';
export { WaldeLedgerAccessError } from './sdk/domain/errors/walde-ledger-access-error';
export type { WaldeApiRegistry } from './sdk/domain/entities/api';
export { WaldeInput } from './sdk/domain/entities/task-input';
export type { WaldeInputIssue, WaldeInputSchema, WaldeInputSchemaResult } from './sdk/domain/entities/task-input';
export { WaldeTrigger } from './sdk/domain/entities/task-trigger';
export type { TriggerKind } from './sdk/domain/entities/task-trigger';
export type {
  BaseTriggerSource,
  TaskTriggerSource,
  HttpApiTriggerSource,
  TaskInvocationEvent,
  TaskInvocation,
} from './sdk/domain/entities/task-invocation';
export type { TaskExecutionOutcome } from './sdk/domain/entities/task-outcome';
export type {
  TaskKind,
  TaskExecution,
  ITaskLogger,
  ITaskCloud,
  TaskContext,
  ApiTaskContext,
} from './sdk/domain/entities/task-context';
export { WaldeEnv } from './sdk/domain/entities/environment';
export type {
  EnvironmentEntryKind,
  VariableDeclaration,
  SecretDeclaration,
  EnvironmentDeclaration,
  WaldeEnvironment,
} from './sdk/domain/entities/environment';

// WebSocket browser adapter
export { BrowserWebSocketClientFactory } from './sdk/infra/adapters/browser-web-socket-client-factory';
export type { IWebSocketClientFactory } from './sdk/domain/ports/in/web-socket-client-factory';
export type { IWebSocketClient } from './sdk/domain/ports/in/web-socket-client';

// Browser-safe Cognito token refresh (amazon-cognito-identity-js, lazily
// loaded) — the browser twin of the AWS-SDK-backed node provider, so a
// browser-side admin client (e.g. the em-hub's) can own its refresh loop.
export { BrowserCognitoTokenRefreshProvider } from './sdk/infra/adapters/browser-cognito-token-refresh-provider';
export type { TokenRefreshProvider } from './sdk/domain/ports/out/token-refresh-provider';

// The HTTP graph a browser-side admin SDK (em-sdk) composes its shared
// factory from — the same classes browser-admin exports for mediation
// hosts: the fetch-based client, the payload-unwrapping API wrapper, and
// the refresh-aware token provider.
export { AdminHttpClient } from './sdk/infra/adapters/admin-http-client';
export { ApiClient } from './sdk/infra/adapters/api-client';
export { DefaultTokenProvider } from './sdk/infra/adapters/default-token-provider';

// Shared types & entities (no heavy dependencies)
export { Credentials, SiteState, LOCALE_CATALOGUE, LOCALE_CODES, isLocale, localeLabel, findLocaleEntry } from './sdk/domain/entities';
export type { CredentialsProvider } from './sdk/domain/ports/out/credentials-provider';
export type { CertificateAssociationsResult, CertificateAssociation, CertificateAssociationReason } from './sdk/domain/ports/out/site-repository';
export type { LocaleEntry, Locale } from './sdk/domain/entities';

// Mediation vocabulary — serialized commands and results crossing a
// mediation boundary (e.g. the hub's service worker message plane)
export type { CommandDescriptor, CommandOperation } from './sdk/domain/entities/command-descriptor';
export type { SerializedResult } from './sdk/domain/entities/serialized-result';
export { serializeResult, deserializeResult } from './sdk/domain/entities/serialized-result';
export type { FutureMediator } from './sdk/domain/ports/out/future-mediator';
export type { MediableFuture } from './sdk/domain/ports/in/mediable-future';

// Observability net for unmediated direct requests
export { createLoggingFetch } from './sdk/infra/adapters/logging-fetch';
export type { LoggingFetchOptions } from './sdk/infra/adapters/logging-fetch';
export type { FetchImplementation } from './sdk/infra/adapters/http-request-handler';

// Error types
export { WaldeError } from './sdk/domain/errors/walde-error';
export { WaldeAuthenticationError } from './sdk/domain/errors/walde-authentication-error';
export { WaldeAuthFlowError } from './sdk/domain/errors/walde-auth-flow-error';
export type { WaldeAuthFlowErrorReason } from './sdk/domain/errors/walde-auth-flow-error';
export { WaldeForbiddenError } from './sdk/domain/errors/walde-forbidden-error';
export { WaldeUserPoolAccessError } from './sdk/domain/errors/walde-user-pool-access-error';
export type { WaldeUserPoolAccessErrorDetails } from './sdk/domain/errors/walde-user-pool-access-error';
export { WaldeUserPoolUserError } from './sdk/domain/errors/walde-user-pool-user-error';
export type { WaldeUserPoolUserErrorReason } from './sdk/domain/errors/walde-user-pool-user-error';
export { WaldeConfigurationError } from './sdk/domain/errors/walde-configuration-error';
export { WaldeUsageError } from './sdk/domain/errors/walde-usage-error';

// Re-export STD utilities
export * from './std';

// Re-export domain types needed for frontend
export type { Content, FrontendContent, ContentPart, MarkdownPart, KeyValuePart, StringPart, Manifest, ManifestContent } from './sdk/domain/entities';
export type { FormatPart } from './sdk/domain/entities';
export type { TextPart, DatePart, NumberPart, ImagePart, FilePart, SelectPart, ReferencePart, ReferenceListPart } from './sdk/domain/entities';
export type { FormatDefinition, FieldDefinition } from './sdk/domain/entities/format-definition';

// Brief domain types
export { Brief, BriefEvent } from './sdk/domain/entities/brief';
export type { BriefEnvelope, BriefState, SectionKey, BriefComment, Mockup, MockupState, BriefAsset, BriefEventType, CostEstimateAddPayload, ImplementationOutcome, ImplementationStartedPayload, ImplementationTimeoutPayload, ImplementationCompletedPayload, TodoItem, TodoStatus, BriefTodos } from './sdk/domain/entities/brief';
export { Estimate, EstimateEvent } from './sdk/domain/entities/estimate';
export type { EstimateEnvelope, EstimateState, EstimateCadence, EstimateRiskLevel, EstimateInclusion, EstimateComment, EstimateEditPayload, EstimateCommentAddPayload, EstimateEventType, EstimateRequirementEntry, EstimateScopeModule, EstimateModuleRisk, EstimateLifecyclePhase, EstimateFinancialLine } from './sdk/domain/entities/estimate';
export { MockupHtmlFuture } from './sdk/infra/futures/mockup-html-future';
export { AssetBytesFuture } from './sdk/infra/futures/asset-bytes-future';

// Asset previews — the derived renditions of a PDF asset (spec
// issues/2026-12-03-pdf-preview-auto-generation). Types only: the surface is
// the futures `walde.asset(source)` and `walde.assets()` expose, each ending
// in `resolve()`.
export type { AssetPreview, AssetPreviews, AssetPreviewBox, AssetKeySource } from './sdk/domain/entities/asset-preview';
export type { AssetManifest, AssetManifestEntry, AssetPreviewState, AssetPreviewReason, AssetPreviewRendition } from './sdk/domain/entities/asset-manifest';
export type { AssetManifestFuture } from './sdk/infra/futures/asset-manifest-future';
export type { AssetPreviewFuture, AssetPreviewsFuture } from './sdk/infra/futures/asset-preview-future';
export type { FrontendAssetFuture } from './sdk/infra/futures/frontend-asset-future';

// Usage — the tenant's wallet and statement reads (spec
// issues/2026-11-14-plan-included-usage). The result types the hub names;
// the futures themselves ride the browser-admin entry's admin root.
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
  UsageBreakdown,
  UsageBreakdownInput,
} from './sdk/domain/entities/usage';

// Task error lookup type (spec issues/2026-12-16-task-error-lookup)
export type { SiteTaskError } from './sdk/domain/entities/site-task-error';

// Store browser types (spec issues/2026-12-12-store-browser)
export type { SiteStoreSummary, SiteStoreIndexSummary, SiteStoreIndexStatus, SiteStorePage, SiteStoreDocument } from './sdk/domain/entities/site-store';

// Site environment types (spec issues/2026-12-11-env-vars-secrets)
export type {
  SiteEnvironment,
  SiteEnvironmentEntry,
  SiteEnvironmentVariable,
  SiteEnvironmentSecret,
  SiteEnvironmentPropagation,
  SiteEnvironmentPropagationState,
  SiteEnvironmentSize,
} from './sdk/domain/entities/site-environment';

// Knowledge Base read-path types
export type {
  KnowledgeBaseMatch,
  KnowledgeBaseObjectReference,
  KnowledgeBaseFetchResult,
} from './sdk/domain/entities/knowledge-base';

// WebSocket session types for hub chat
export type { ChatNewData, ChatStreamData, ChatStreamEndData, ChatThinkingData, ChatMessageCompleteData, ChatAttachmentStatusData, ChatCostEstimateData, BackgroundTaskAgent, BriefUpdatedData, BriefTodosData, EstimateUpdatedData, UiNavData, ContextItem, OpeningDisplay } from '@walde.ai/ws-protocol';
export type { IWaldeWSSession } from './sdk/domain/ports/in/walde-ws-session';

// Google sign-in of a federated user pool
export type {
  GoogleAuthFuture,
  GoogleSignInFuture,
  GoogleCompleteSignInFuture,
  GoogleAvailableFuture,
  GoogleSignInOptions,
} from './sdk/infra/futures/google-auth-future';
export type { CompletedGoogleSignIn } from './sdk/domain/interactors/auth/complete-google-sign-in';
export type { UserPoolFederationConfig } from './sdk/domain/entities/auth/user-pool-config';

// Presets: the types a frontend names a preset's pool and its `me` API with.
export type { WaldeAuthMe, WaldeAuthPresetUserPool, WaldeAuthPresetBuiltUserPool } from './sdk/presets/auth';
export type { WaldePresetApi } from './sdk/domain/entities/preset';
