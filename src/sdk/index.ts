// Factories
export { WaldeAdminFactory } from './infra/factories/walde-admin-factory';
export { WaldeAdminConfigFactory } from './infra/factories/walde-admin-config-factory';
export type { ResolvedWaldeAdminEndpoint, WaldeAdminConfigSource } from './infra/factories/walde-admin-config-factory';
export { MakeWaldeAdmin } from './make-walde-admin';
export { MakeWalde } from './make-walde';

// WebSocket sessions
export { WSClientSession } from './infra/sessions/ws-client-session';
export { WaldeWSSession } from './infra/sessions/walde-ws-session';
export type { IWaldeWSSession } from './domain/ports/in/walde-ws-session';
export { WaldeAdmin } from './infra/futures/walde-admin-future';

// Domain entities
export {
  Content,
  ContentFormat,
  ContentPart,
  ContentState,
  ContentVersion,
  Credentials,
  DatePart,
  DnsEntry,
  File,
  FilePart,
  Format,
  FrontendContent,
  ImagePart,
  KeyValuePart,
  Manifest,
  ManifestContent,
  MarkdownPart,
  NumberPart,
  ReferenceListPart,
  ReferencePart,
  SelectPart,
  Site,
  SiteState,
  CustomDomainStatus,
  LOCALE_CATALOGUE,
  LOCALE_CODES,
  isLocale,
  localeLabel,
  findLocaleEntry,
  StringPart,
  TextPart,
  UiUploadCredentials,
  WaldeAdminConfig,
  WorkspaceConfig,
  ProjectWorkspaceConfig,
  MinimalProjectWorkspaceConfig,
} from './domain/entities';
export type {
  FormatPart,
  FormatDefinition,
  FieldDefinition,
  FieldDefinitionInput,

  CustomDomain,
  DnsEntryRequirement,
  DnsEntryRole,
  LocaleEntry,
  Locale,
  WaldeAdminConfigData,
  PartialWaldeAdminConfigData,
  WorkspaceUiConfig,
  LegacyWorkspaceContentConfig,
} from './domain/entities';

// Tasks — the executable unit of backend work. `WaldeTask` is the base
// class; a Task declares an `inputSchema` (`WaldeInput.none()` for one that
// takes no payload), its `triggers` (`WaldeTrigger`), and its `handler`.
// Inside the handler, `this.context` carries the execution, the event that
// caused it, a logger, and the outbound cloud surface.
export { WaldeTask } from './domain/entities/task';
export type { WaldeInputIssue, WaldeInputSchema, WaldeInputSchemaResult } from './domain/entities/task-input';
export { WaldeInput } from './domain/entities/task-input';
export { WaldeRawRequest } from './domain/entities/raw-request';
// Where a task runs: `readonly runtime = WaldeRuntime.dedicated({ memory: 1024, timeout: '5m' })`.
export { WaldeRuntime, RUNTIME_BRAND } from './domain/entities/task-runtime-declaration';
export type {
  WaldeContainerPoolOptions,
  WaldeContainerPoolRuntime,
  WaldeContainerSize,
  WaldeDedicatedRuntime,
  WaldeDedicatedRuntimeOptions,
  WaldeJobRuntime,
  WaldeJobRuntimeOptions,
  WaldeGroupedRuntime,
  WaldePooledRuntime,
  WaldeSharedRuntimeOptions,
  WaldeDuration,
  WaldeTaskRuntime,
} from './domain/entities/task-runtime-declaration';
export { WaldeTrigger, SCHEDULE_BRAND, TRIGGER_BRAND, TRIGGER_PAYLOAD } from './domain/entities/task-trigger';
export type {
  TriggerKind,
  IdentifiedTriggerKind,
  IdentifiedTrigger,
  TaskTrigger,
  WaldeScheduleTrigger,
  WaldeEventTrigger,
  WaldeWhatsAppTrigger,
  WaldeConversationOptions,
  WaldeConversationTrigger,
  WaldeScheduleValue,
} from './domain/entities/task-trigger';
export type {
  WaldeScheduleSpec,
  IntervalScheduleSpec,
  DailyScheduleSpec,
  WeeklyScheduleSpec,
  MonthlyScheduleSpec,
  OnceScheduleSpec,
  CronScheduleSpec,
  ScheduleSpecType,
  ScheduleIntervalUnit,
} from './domain/entities/schedule-spec';
export { validateScheduleSpec } from './domain/entities/schedule-spec';
export type { ScheduleSpecValidation } from './domain/entities/schedule-spec';
// A schedule, written as a sentence: `WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome')`.
// The builder validates each argument as it runs; a calendar schedule is a
// step until `inTimeZone` completes it.
export { WaldeSchedule, WALDE_WEEKDAYS, describeSchedule, renderScheduleSource } from './domain/entities/schedule';
export type {
  WaldeScheduleBuilder,
  WaldeWeekday,
  WaldeScheduleEveryStep,
  WaldeScheduleAtStep,
  WaldeScheduleWeeklyStep,
  WaldeScheduleMonthlyStep,
  WaldeScheduleTimeZoneStep,
  WaldeScheduleOnceStep,
  WaldeScheduleCronStep,
} from './domain/entities/schedule';
export { resolveLocalTime } from './domain/entities/resolve-local-time';
export type { LocalTimeResolution } from './domain/entities/resolve-local-time';
// An application event, defined once anywhere in the cloud package:
// `WaldeEvent.define({ name, payload })`. The definition carries the brand,
// the name and the structural schema of the payload; `readEventPayload`
// validates a publication against it, as `events().emit` does.
export { WaldeEvent, EVENT_BRAND, EVENT_NAME_PATTERN, PLATFORM_EVENT_NAMES, isSubscribableEventName, isWaldeEventName, isWaldeEventDefinition, readEventPayload, EVENT_DATA_MAX_BYTES } from './domain/entities/walde-event';
export type { WaldeEventDefinition, WaldeEventDefinitionInput, EventPayloadRead } from './domain/entities/walde-event';
export type {
  BaseTriggerSource,
  TaskTriggerSource,
  HttpApiTriggerSource,
  ScheduleTriggerSource,
  EventTriggerSource,
  WorkflowStepTriggerSource,
  TaskInvocationEvent,
  TaskInvocation,
} from './domain/entities/task-invocation';
export type { TaskExecutionOutcome } from './domain/entities/task-outcome';
export type {
  TaskKind,
  TaskExecution,
  ITaskLogger,
  ITaskCloud,
  ITaskEvents,
  TaskContext,
  TaskSite,
  ApiTaskContext,
} from './domain/entities/task-context';
export type { NewTaskCaseFile, TaskCase, TaskCaseFile } from './domain/entities/task-case';
export { InvocationAdapterRegistry } from './domain/entities/invocation-adapter-registry';
export type {
  IInvocationAdapter,
  InvocationDecodeResult,
  InvocationCompletionParams,
  InvocationRejection,
} from './domain/ports/in/invocation-adapter';
export type { ITaskContextProvider } from './domain/ports/out/task-context-provider';
export type {
  ITaskCallerGate,
  TaskCallerAdmission,
  TaskCallerGateInput,
  TaskCallerRefusal,
} from './domain/ports/out/task-caller-gate';

// Cloud API entities — the HTTP specialization of a Task
export { WaldeApi } from './domain/entities/api';
export type { WaldeApiInput, WaldeApiRegistry } from './domain/entities/api';
export type { CloudDeployResult, CloudApiDeployResult } from './domain/entities/cloud-api-deploy-result';
export type {
  CloudDeployState,
  CloudDeployPlatformState,
  CloudDeployStatus,
  CloudDeploySummary,
} from './domain/entities/cloud-deploy-status';
export type { CloudDeployChanges } from './domain/entities/cloud-deploy-changes';
export { EMPTY_CLOUD_DEPLOY_CHANGES, renderCloudDeployChanges } from './domain/entities/cloud-deploy-changes';
export type { CloudApiDeploysRepository } from './domain/ports/out/cloud-api-deploys-repository';
export { SiteDeploysFuture } from './infra/futures/site-deploys-future';
export { SiteDeploysListFuture } from './infra/futures/site-deploys-list-future';
export { SiteDeployFuture } from './infra/futures/site-deploy-future';
export { SiteDeployStatusFuture } from './infra/futures/site-deploy-status-future';
export { WaldeCloudDeployError } from './domain/errors/walde-cloud-deploy-error';
export { WaldeNewerContentKeptError } from './domain/errors/walde-newer-content-kept-error';
export type { WaldeKeptContent } from './domain/errors/walde-newer-content-kept-error';
export { WaldeUploadError } from './domain/errors/walde-upload-error';
export type { WaldeUploadFailure } from './domain/errors/walde-upload-error';
export { WaldeCloudApiError } from './domain/errors/walde-cloud-api-error';
export type { WaldeCloudApiErrorDetails } from './domain/errors/walde-cloud-api-error';
export { UNCONFIRMED_DEPLOY_WARNING } from './domain/interactors/cloud/push-cloud-tasks';
export type { WaldeCloudDeployErrorDetails, WaldeCloudDeployOutcome } from './domain/errors/walde-cloud-deploy-error';
export type { CloudContainerPoolGroup, CloudDeployTriggerSummaryRow, CloudDeployWorkflowTriggerSummaryRow, CloudSharedLambda } from './domain/entities/cloud-deploy-result';
export { renderCloudApiCustomPaths } from './domain/entities/cloud-api-custom-path';
export type { CloudApiCustomPath } from './domain/entities/cloud-api-custom-path';

// Deploy history — a project's changes and its stages' deployments (spec issues/2026-12-17-deploy-history)
export type {
  ProjectChange,
  ProjectChangesPage,
  ChangeDeployment,
  ChangeDeploymentInProgress,
  ChangeDeploymentCompleted,
  ChangeDeploymentFailed,
} from './domain/entities/project-change';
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
} from './domain/entities/stage-deployment';
export { ProjectChangesFuture, ProjectChangesListFuture } from './infra/futures/project-changes-future';
export { ProjectChangeFuture, ProjectChangeGetFuture } from './infra/futures/project-change-future';
export { ProjectStageFuture } from './infra/futures/project-stage-future';
export { StageDeployFuture } from './infra/futures/stage-deploy-future';
export { StageDeploymentFuture, StageDeploymentStatusFuture } from './infra/futures/stage-deployment-future';
export { StageDeploymentsFuture, StageDeploymentsListFuture } from './infra/futures/stage-deployments-future';
export type { ProjectStageAccessor } from './infra/futures/project-future';
export { WaldeDeployError } from './domain/errors/walde-deploy-error';
export type { WaldeDeployErrorDetails, WaldeDeployOutcome } from './domain/errors/walde-deploy-error';
export type { ProjectDeploymentsRepository } from './domain/ports/out/project-deployments-repository';

// Environment variables and secrets — authoring surface and management types
// (spec issues/2026-12-11-env-vars-secrets)
export {
  WaldeEnv,
  ENVIRONMENT_NAME_PATTERN,
  RESERVED_ENVIRONMENT_PREFIXES,
  validateEnvironmentName,
  readApiEnvironmentDeclarations,
} from './domain/entities/environment';
export type {
  EnvironmentEntryKind,
  CloudApiEnvironmentDeclaration,
  VariableDeclaration,
  SecretDeclaration,
  EnvironmentDeclarationEntry,
  EnvironmentDeclaration,
  WaldeEnvironmentValues,
  WaldeEnvironment,
  VariableDeclarationOptions,
} from './domain/entities/environment';
export type {
  SiteEnvironment,
  SiteEnvironmentEntry,
  SiteEnvironmentVariable,
  SiteEnvironmentSecret,
  SiteEnvironmentPropagation,
  SiteEnvironmentPropagationState,
  SiteEnvironmentSize,
  UnconfiguredRequiredEntry,
} from './domain/entities/site-environment';
export type { UndeclaredEnvironmentRead } from './domain/entities/undeclared-environment-read';
export { unconfiguredRequiredEntriesOf } from './domain/entities/site-environment';
export type { SiteEnvironmentRepository } from './domain/ports/out/site-environment-repository';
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
} from './infra/futures/site-environment-future';

// Stores — the authoring surface (spec issues/2026-12-05-walde-store, part
// 2, extended by issues/2026-12-12-walde-user-pools part 1): a store is a
// class extending `WaldeStore`, a schema version a class extending
// `WaldeStoreVersion`, and a handler declares the resources it uses as grants
// in `readonly permissions`, reached through `this.cloud()`. The descriptor
// validator below is what the push's generated entry calls inside its child
// process; it rides the node surface only.
export { WaldeStore } from './domain/entities/store';
export type { WaldeStoreClass, StoreDocument } from './domain/entities/store';
export { WaldeStoreVersion } from './domain/entities/store-version';
export { WaldeGrant } from './domain/entities/grant/walde-grant';
export type { WaldeAnyGrant } from './domain/entities/grant/walde-grant';
export type { WaldeStoreGrant, WaldeStoreCapability } from './domain/entities/store-grant';
export {
  USER_POOL_GRANT_KIND_NAME,
  USER_POOL_CAPABILITIES,
  USER_POOL_CAPABILITY_METHODS,
  USER_POOL_CAPABILITY_IAM_ACTIONS,
  USER_POOL_OPERATIONS_TABLE,
  WaldeUserPoolGrant,
} from './domain/entities/user-pool-grant';
export type {
  UserPoolCapability,
  UserPoolOperationName,
  UserPoolOperationSpec,
} from './domain/entities/user-pool-grant';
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
} from './domain/entities/pool-user';
export type { SiteUserAccount, SiteUserAccountChannel, SiteUserLinkCode } from './domain/entities/site-user-account';
export { SITE_USER_ACCOUNT_CHANNELS } from './domain/entities/site-user-account';
export type { SiteUserAccountOperations } from './domain/ports/in/site-user-account-operations';
export { SiteUserAccountOperationFuture, SiteUserAccountsFuture } from './infra/futures/site-user-accounts-future';
export type { WaldeCloud, WaldeGrantedCloud, WaldeGrantedStore, WaldeMissingPermission } from './domain/entities/grant/walde-cloud-types';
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
} from './domain/ports/in/store-operations';
export type { WaldeStoreIndex } from './domain/entities/store-index';
export type { WaldeStoreCondition, WaldeStoreConditionBuilder, WaldeStoreSortKeyRange } from './domain/entities/store-condition';
export type { WaldeGrantedTransaction, WaldeGrantedTransactionStore } from './domain/entities/grant/walde-cloud-types';
export type {
  WaldeUserPoolOperations,
  WaldeGrantedUserPool,
  WaldeGrantedUserPoolUser,
  WaldeGrantedUserPoolUserDraft,
  WaldeGrantedUserPoolUserGroup,
  WaldeGrantedUserPoolGroup,
  WaldeUserPoolListOperation,
  WaldeUserPoolResolvable,
} from './domain/ports/in/user-pool-operations';
export type { LegacyStoreAccessFinding } from './domain/interactors/workspace/find-legacy-store-access';
// The user errors of the data plane ride the same surface: a store or user-pool
// operation the handler did not grant, a user-pool domain error, and a document
// the store's schema versions refuse. The engine errors and terminal futures are
// node-only and ride `@walde.ai/sdk/node`.
export { WaldeStoreAccessError } from './domain/errors/walde-store-access-error';
export { WaldeStoreSchemaError } from './domain/errors/walde-store-schema-error';
export { WaldeStoreContentionError } from './domain/errors/walde-store-contention-error';
export { WaldeStoreIndexNotReadyError } from './domain/errors/walde-store-index-not-ready-error';
export { WaldeUserPoolAccessError } from './domain/errors/walde-user-pool-access-error';
export type { WaldeUserPoolAccessErrorDetails } from './domain/errors/walde-user-pool-access-error';
export { WaldeUserPoolUserError } from './domain/errors/walde-user-pool-user-error';
export type { WaldeUserPoolUserErrorReason } from './domain/errors/walde-user-pool-user-error';
export { WaldeSiteUserAccountError, WALDE_SITE_USER_ACCOUNT_ERROR_REASONS, isWaldeSiteUserAccountErrorReason } from './domain/errors/walde-site-user-account-error';
export type { WaldeSiteUserAccountErrorReason } from './domain/errors/walde-site-user-account-error';
export { readStoreModule } from './domain/interactors/cloud/read-store-module';
export { readChartModule } from './domain/interactors/cloud/read-chart-module';
// Charts of accounts — the authoring surface (spec issues/2026-12-17-walde-ledger
// spec-02): a chart is a class extending `WaldeChartOfAccounts` under
// dev/cloud/src/charts, its properties versions are `WaldeStoreVersion`
// classes, and a handler reaches it through `this.cloud().chart(Chart)`.
export { WaldeChartOfAccounts } from './domain/entities/chart-of-accounts';
export type { WaldeChartOfAccountsClass, WaldeChartPropertiesSetting, ChartProperties } from './domain/entities/chart-of-accounts';
export type { WaldeChartGrant, WaldeChartCapability } from './domain/entities/grant/chart-grant';
export type {
  WaldeAccount,
  WaldeAccountInput,
  WaldeAccountCreateResult,
  WaldeAccountPage,
  WaldeAccountType,
  WaldeAccountStatus,
  WaldeNormalBalance,
  WaldeChartSummary,
} from './domain/entities/chart/account';
export { applyJsonMergePatch } from './domain/entities/chart/json-merge-patch';
export type { WaldeJsonMergePatch } from './domain/entities/chart/json-merge-patch';
export type {
  WaldeChartOperations,
  WaldeChartBookOperations,
  WaldeAccountOperations,
  WaldeAccountPropertiesOperations,
  WaldeAccountListOperation,
  WaldeChartResolvable,
} from './domain/ports/in/chart-operations';
export type { WaldeGrantedChart, WaldeGrantedChartBook, WaldeGrantedAccount } from './domain/entities/grant/walde-cloud-types';
export { WaldeChartError } from './domain/errors/walde-chart-error';
export type { WaldeChartErrorReason } from './domain/errors/walde-chart-error';
export { WaldeChartAccessError } from './domain/errors/walde-chart-access-error';
export { readLedgerModule } from './domain/interactors/cloud/read-ledger-module';
// Ledgers — the authoring surface (spec issues/2026-12-17-walde-ledger
// spec-03): a ledger is a class extending `WaldeLedger` under
// dev/cloud/src/ledgers that names its chart, and a handler reaches it
// through `this.cloud().ledger(Ledger)`.
export { WaldeLedger } from './domain/entities/ledger';
export type { WaldeLedgerClass } from './domain/entities/ledger';
export type { WaldeLedgerGrant, WaldeLedgerCapability } from './domain/entities/grant/ledger-grant';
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
} from './domain/entities/ledger/ledger-entry';
export type { WaldeLedgerBalance, WaldeTrialBalance, WaldeTrialBalanceGroup, WaldeTrialBalanceGroupTotals } from './domain/entities/ledger/signed-balance';
export type { WaldeLedgerAudit, WaldeLedgerAuditDiscrepancy } from './domain/entities/ledger/ledger-wire';
export { WaldeLedgerError, WALDE_LEDGER_ERROR_REASONS } from './domain/errors/walde-ledger-error';
export type { WaldeLedgerErrorReason } from './domain/errors/walde-ledger-error';
export type {
  WaldeLedgerOperations,
  WaldeLedgerBookOperations,
  WaldeLedgerBooksOperations,
  WaldeLedgerEntriesOperations,
  WaldeLedgerPageOperation,
  WaldeLedgerRangeOperation,
  WaldeLedgerResolvable,
} from './domain/ports/in/ledger-operations';
export type { WaldeGrantedLedger, WaldeGrantedLedgerBook, WaldeGrantedLedgerEntries } from './domain/entities/grant/walde-cloud-types';
export { WaldeLedgerAccessError } from './domain/errors/walde-ledger-access-error';
export { LedgerDefinitionReader } from './domain/entities/ledger-definition-reader';
// File stores — the authoring surface (spec issues/2026-12-18-file-storage
// spec-01): a file store is a class extending `WaldeFiles` under
// dev/cloud/src/files, and a handler reaches it through
// `this.cloud().files(Store)`.
export { WaldeFiles } from './domain/entities/files';
export type { WaldeFilesClass, WaldeFilesAccess } from './domain/entities/files';
export type { WaldeFilesGrant, WaldeFilesCapability } from './domain/entities/files-grant';
export type {
  WaldeFile,
  WaldeFileSummary,
  WaldeFileBody,
  WaldeFilesPage,
  WaldeDownloadTarget,
  WaldeUploadTarget,
} from './domain/entities/file';
export type {
  WaldeFilesOperations,
  WaldeFilesListOperation,
  WaldeFilesResolvable,
  WaldeFilePutInput,
  WaldeFileReadOptions,
  WaldeUploadTargetOptions,
} from './domain/ports/in/files-operations';
// File stores, part 2 (spec issues/2026-12-18-file-storage spec-02): public
// stores, browser uploads, and the frontend's walde.files(...).
export { PUBLIC_SAFE_CONTENT_TYPES, PUBLIC_INLINE_CONTENT_TYPES } from './domain/entities/public-safe-content-types';
export { FrontendFilesFuture, PUBLIC_FILES_ROUTE } from './infra/futures/frontend-files-future';
export type { WaldeFilesRegistry, WaldeFilesName, WaldeRegisteredFiles } from './domain/entities/files-registry';
export type {
  WaldeFilesAddressOf,
  WaldePublicFilesAddress,
  WaldePrivateFilesAddress,
  WaldePrivateFilesUrlRefusal,
} from './infra/futures/frontend-files-future';
export { FrontendFilesUploadFuture, FrontendFilesUploader } from './infra/futures/frontend-files-upload-future';
export { POST_TARGET_FAILURES } from './infra/adapters/files/fetch-files-upload-transport';
export type { WaldeGrantedFiles } from './domain/entities/grant/walde-cloud-types';
export { WaldeFilesAccessError } from './domain/errors/walde-files-access-error';
export { WaldeFilesError, WALDE_FILES_ERROR_REASONS } from './domain/errors/walde-files-error';
export type { WaldeFilesErrorReason } from './domain/errors/walde-files-error';
export { WaldeFilesEngineError } from './domain/errors/walde-files-engine-error';
export { FilesDefinitionReader, isWaldeFilesClass } from './domain/entities/files-definition-reader';
export { FilesDefinition, validateFilePath, FILE_PATH_RULE } from './domain/entities/files-definition';
export { readFilesModule } from './domain/interactors/cloud/read-files-module';
export { FilesFuture, FilesListFuture, FilesOperationFuture } from './infra/futures/files-future';
export { filesBucketName, filesPrefix, filesSignerRoleName } from './domain/entities/resource-names';

// Tools: a tool is a class extending `WaldeTool` under dev/cloud/src/tools,
// which an agent calls. `readToolsModule` is what the push's generated entry
// calls for every tool file.
export { WaldeTool, isWaldeToolClass } from './domain/entities/tool';
export type { WaldeAnyTool, WaldeOptionalTool, WaldeToolClass } from './domain/entities/tool';
export { WaldeModel } from './domain/entities/model-capability';
export type { AgentModelNeed, WaldeModelCapability } from './domain/entities/model-capability';
export { WaldeFileView } from './domain/entities/file-view';
export type { WaldeFileViewRequirement } from './domain/entities/file-view';
export type { WaldeToolListEntry } from './domain/entities/tool-list-entry';
export type { WaldeRunPerson, WaldeToolContext, WaldeToolRun } from './domain/entities/tool-context';
export type { NewWaldeToolFile, WaldeToolFile, WaldeToolFiles } from './domain/entities/tool-files';
export type { ToolDefinition } from './domain/entities/tool-definition';
export { ToolDefinitionReader } from './domain/entities/tool-definition-reader';
export {
  MAX_TOOL_DESCRIPTION_LENGTH,
  RESERVED_TOOL_NAMES,
  RESERVED_TOOL_NAME_PREFIX,
  toolNameOf,
} from './domain/entities/tool-name';
export { formatIssueList } from './domain/entities/input-issues';
export { modelTextOf, toolOutcomeDocumentOf } from './domain/entities/tool-outcome';
export type { ToolOutcome, ToolOutcomeDocument } from './domain/entities/tool-outcome';
export type { IToolContextProvider } from './domain/ports/out/tool-context-provider';
export { readToolsModule } from './domain/interactors/cloud/read-tools-module';
// Agents: an agent and its profiles are classes extending `WaldeAgent` and
// `WaldeAgentProfile` under dev/cloud/src/agents. `readAgentsModule` is what
// the push's generated entry calls for the whole directory.
export { WaldeAgent, isWaldeAgentClass } from './domain/entities/agent';
export type { WaldeAgentClass } from './domain/entities/agent';
export { WaldeAgentProfile, isWaldeAgentProfileClass } from './domain/entities/agent-profile';
export type { WaldeAgentChat, WaldeAgentProfileClass } from './domain/entities/agent-profile';
export { MAX_VOICE_INSTRUCTIONS_LENGTH } from './domain/entities/agent-voice';
export type { WaldeAgentVoice } from './domain/entities/agent-voice';
export type { AgentChatDefinition, AgentDefinition, AgentProfileDefinition, AgentSkill } from './domain/entities/agent-definition';
export { AgentDefinitionReader, MAX_AGENT_INSTRUCTIONS_LENGTH } from './domain/entities/agent-definition-reader';
export type { AgentSources, NamedSkillClass } from './domain/entities/agent-definition-reader';
export { MAX_AGENT_GOAL_LENGTH, MAX_AGENT_MODEL_LENGTH, MAX_AGENT_STEP_INPUT_LENGTH, MAX_BUSINESS_NAME_LENGTH, MAX_CHAT_DESCRIPTION_LENGTH, MAX_CHAT_NAME_LENGTH } from './domain/entities/agent-limits';
export { AgentProfileDefinitionReader } from './domain/entities/agent-profile-definition-reader';
export type { AgentProfileSources } from './domain/entities/agent-profile-definition-reader';
export { composeAgent } from './domain/entities/composed-agent';
export type { AgentStepTools, AgentToolSource, ComposedAgent, ComposedAgentTool } from './domain/entities/composed-agent';
// Agent steps: a goal for an agent with the shape of its result, a class extending `WaldeAgentStep` under dev/cloud/src/steps.
export { WaldeAgentStep, isWaldeAgentStepClass } from './domain/entities/agent-step';
export type { WaldeAgentStepClass } from './domain/entities/agent-step';
export type { AgentStepDefinition } from './domain/entities/agent-step-definition';
export { AgentStepDefinitionReader } from './domain/entities/agent-step-definition-reader';
export type { AgentStepSources } from './domain/entities/agent-step-definition-reader';
export { readStepsModule } from './domain/interactors/cloud/read-steps-module';
export { composeGoalMessage } from './domain/entities/goal-message';
export { RESERVED_AGENT_HANDLE, agentDisplayNameOf, agentHandleOf } from './domain/entities/agent-handle';
export { AGENT_TASK_KIND, RESERVED_TASK_NAME_PREFIXES, chatTaskNameOf, stepTaskNameOf } from './domain/entities/agent-task-name';
export { readAgentsModule } from './domain/interactors/cloud/read-agents-module';
// Workflows: a workflow is a class extending `WaldeWorkflow` under
// dev/cloud/src/workflows, whose steps run the project's tasks.
// `readWorkflowModule` is what the push's generated entry calls.
export { readWorkflowModule } from './domain/interactors/cloud/read-workflow-module';
export { WaldeStep } from './domain/entities/workflow/walde-step';
export type {
  WaldeForEachStep, WaldeStepClass, WaldeStepCollection, WaldeStepDeclaration, WaldeStepLoop, WaldeStepOptions, WaldeWait, WaldeWaitStep, WaldeWaitStepOptions, WaldeWorkflowStep,
  WorkflowListCallback, WorkflowTimeCallback,
} from './domain/entities/workflow/walde-step';
// Callback steps: a class extending `WaldeCallbackStep` under
// dev/cloud/src/steps asks another system, whose answer is its output.
export { WaldeCallbackStep, isWaldeCallbackStepClass } from './domain/entities/workflow/walde-callback-step';
export type { WaldeCallbackStepClass } from './domain/entities/workflow/walde-callback-step';
export type { WaldeCompletionToken } from './domain/entities/workflow/completion-token';
// Human steps: a class extending `WaldeHumanStep` under dev/cloud/src/steps
// asks a Walde user on WhatsApp, whose reply is its output.
export { WaldeHumanStep, isWaldeHumanStepClass } from './domain/entities/workflow/walde-human-step';
export type { WaldeHumanQuestion, WaldeHumanRecipient, WaldeHumanReplyPart, WaldeHumanStepClass } from './domain/entities/workflow/walde-human-step';
export { Retry } from './domain/entities/workflow/retry';
export type { RetryPolicy } from './domain/entities/workflow/retry';
export { WaldeTransition } from './domain/entities/workflow/walde-transition';
export type { WaldeAnyStepOrigin, WaldeTransitionOrigin, WaldeTransitionRow, WaldeTransitionTargets } from './domain/entities/workflow/walde-transition';
export type { WaldeCaseOpening } from './domain/entities/workflow/walde-case-opening';
export { WaldeWorkflow } from './domain/entities/workflow/walde-workflow';
export type { WaldeWorkflowClass, WaldeWorkflowTrigger, WorkflowUpgradePolicy } from './domain/entities/workflow/walde-workflow';
export { WaldeWorkflowVersion } from './domain/entities/workflow/walde-workflow-version';
export type { WaldeWorkflowVersionClass, WaldeWorkflowVersionState } from './domain/entities/workflow/walde-workflow-version';
export type { WaldeWorkflowVersionChain, WaldeWorkflowVersionsFactory } from './domain/entities/workflow/workflow-version-chain';
export type { WaldeConversationFile, WaldeConversationRequest } from './domain/entities/workflow/conversation-request';
export type { WaldeWhatsAppFile, WaldeWhatsAppMessage } from './domain/entities/workflow/whatsapp-message';
export type { WorkflowCondition, WorkflowConditionNode, WorkflowStateReference } from './domain/entities/workflow/workflow-condition';
// Case categories: the paths a project files its cases under, one class
// extending `WaldeCaseCategories` in dev/cloud/src/cases/categories.ts.
// `readCaseCategoriesModule` is what the push's generated entry calls.
export { readCaseCategoriesModule } from './domain/interactors/cloud/read-case-categories-module';
// `readWhatsAppTemplateModule` is what the push's generated entry calls.
export { readWhatsAppTemplateModule } from './domain/interactors/cloud/read-whatsapp-template-module';
export { WaldeWhatsAppTemplate } from './domain/entities/whatsapp-template';
export type { WaldeWhatsAppTemplateClass } from './domain/entities/whatsapp-template';
export type { WaldeWhatsAppTemplateParams } from './domain/entities/whatsapp-template-message';
export { WaldeCaseCategories } from './domain/entities/case/case-categories';
export type { WaldeCaseCategoriesClass } from './domain/entities/case/case-categories';
export type { WaldeCaseCategoriesRegistry, WaldeCaseCategory } from './domain/entities/case/case-categories-registry';
// Cases in cloud code (#2074): a task declares `WaldeCases.grant()` in its
// `permissions` and works through `this.cloud().cases()` and `.case(...)`.
export { WaldeCases } from './domain/entities/grant/case-grant';
export type { WaldeCaseCapability, WaldeCaseGrant } from './domain/entities/grant/case-grant';
export type { WaldeCloudCase, WaldeCloudCaseRequester } from './domain/entities/grant/walde-cloud-case';
export type { WaldeGrantedCase, WaldeGrantedCases } from './domain/entities/grant/walde-cloud-types';
export type {
  CaseChangeOptions,
  CloudCaseFileParams,
  CloudCaseListParams,
  CloudStartExecutionOnNewCaseParams,
  WaldeCaseResolvable,
  WaldeCloudCaseOperations,
  WaldeCloudCasesOperations,
} from './domain/ports/in/cloud-case-operations';
export type { CasePoolUser, CloudCaseUser, SignedInCaseUser } from './domain/entities/case/signed-in-case-user';
export type { AttachedCaseFile, CaseReference, PostedCaseComment, StartedTaskExecution } from './domain/entities/case/task-case-operations';
export { WaldeCaseAccessError } from './domain/errors/walde-case-access-error';
// The Inbox of the hub: a tool by which an agent leaves notes there.
export { WaldeInbox } from './domain/entities/inbox';
export type { WaldeNoteRecipient, WaldePlatformTool } from './domain/entities/inbox';
// Skills: a skill is a class extending `WaldeSkill` under dev/cloud/src/skills
// with a `SKILL.md` in the folder beside it.
export { WaldeSkill, isWaldeSkillClass } from './domain/entities/skill';
export type { WaldeSkillClass, WaldeSkillFile } from './domain/entities/skill';
export type { SkillDefinition } from './domain/entities/skill-definition';
export { SkillDefinitionReader } from './domain/entities/skill-definition-reader';
export type { NamedToolClass, SkillSources } from './domain/entities/skill-definition-reader';
export { MAX_SKILL_DESCRIPTION_LENGTH, MAX_SKILL_TEXT_LENGTH, parseSkillDocument } from './domain/entities/skill-document';
export type { SkillDocument } from './domain/entities/skill-document';
// Connectors: a connector is a class extending `WaldeConnector` under
// dev/cloud/src/connectors with a `SKILL.md` in the folder beside it. An agent
// or a step names the tools its runs may call with `use()`.
export { WaldeConnector, isWaldeConnectorClass, isWaldeConnectorTool } from './domain/entities/connector';
export type {
  ConnectorRun,
  ConnectorToolContext,
  WaldeAnyConnectorTool,
  WaldeConnectorClass,
  WaldeConnectorTool,
  WaldeConnectorToolDeclaration,
} from './domain/entities/connector';
export { ConnectorUse } from './domain/entities/connector-use';
export { ChannelConnectorUse, WaldeChannelConnector, WaldeHub, WaldeTelegram, WaldeWhatsApp } from './domain/entities/channel-connectors';
export type { AllowedMessage, ChannelMessageLimits, ConversationChannel, WaldeWhatsAppUseOptions } from './domain/entities/channel-connectors';
// The events of the WhatsApp numbers that a business connects: `WaldeWhatsApp.Message` and `WaldeWhatsApp.Status`.
export type {
  WaldeWhatsAppButton, WaldeWhatsAppContact, WaldeWhatsAppCustomer, WaldeWhatsAppCustomerMessage, WaldeWhatsAppCustomerMessageType, WaldeWhatsAppDeliveryError,
  WaldeWhatsAppDeliveryErrorReason, WaldeWhatsAppDeliveryStatus, WaldeWhatsAppMedia, WaldeWhatsAppMessageStatus, WaldeWhatsAppNumberRef, WaldeWhatsAppTranscription,
} from './domain/entities/whatsapp-events';
// WhatsApp in cloud code (#2088): a task declares `WaldeWhatsApp.grant().send()` in its
// `permissions` and answers through `this.cloud().whatsapp()`.
export type { WaldeWhatsAppCapability, WaldeWhatsAppGrant } from './domain/entities/grant/whatsapp-grant';
export type { WaldeGrantedWhatsApp } from './domain/entities/grant/walde-cloud-types';
export type { WaldeWhatsAppButtonsParams, WaldeWhatsAppDocumentParams, WaldeWhatsAppImageParams, WaldeWhatsAppReplyButton } from './domain/entities/whatsapp-content';
export type {
  WaldeCloudWhatsAppOperations, WaldeWhatsAppMediaOperations, WaldeWhatsAppReceivedOperations, WaldeWhatsAppRecipientOperations, WaldeWhatsAppResolvable, WhatsAppNumberParams,
} from './domain/ports/in/cloud-whatsapp-operations';
export type { SentWhatsAppMessage, WhatsAppMediaFile } from './domain/ports/out/whatsapp-gateway';
export { WaldeWhatsAppAccessError } from './domain/errors/walde-whatsapp-access-error';
// Stripe in cloud code (#2090): a task declares `WaldeStripe.grant().write()` in its
// `permissions` and calls Stripe's own client, `this.cloud().stripe(Stripe)`.
export { WaldeStripe } from './domain/entities/stripe';
export type { WaldeStripeEvent } from './domain/entities/stripe-events';
export type { WaldeStripeEventType } from './domain/entities/walde-cloud-event';
export type { WaldeStripeCapability, WaldeStripeGrant } from './domain/entities/grant/stripe-grant';
export type { WaldeGrantedStripeAccount } from './domain/entities/grant/walde-cloud-types';
export type { WaldeStripeCode } from './domain/entities/stripe/stripe-answer';
export type { WaldeCloudStripeAccountOperations, WaldeStripeClass, WaldeStripeResolvable } from './domain/ports/in/cloud-stripe-operations';
export type { WaldeStripeAccountDetails } from './domain/ports/out/stripe-gateway';
export { WaldeStripeAccessError } from './domain/errors/walde-stripe-access-error';
// Walde's staff in cloud code (#2486): a task declares `WaldeStaff.grant().notify()` in its
// `permissions` and turns to them through `this.cloud().waldeStaff()`.
export { WaldeStaff } from './domain/entities/grant/walde-staff-grant';
export type { WaldeStaffCapability, WaldeStaffGrant } from './domain/entities/grant/walde-staff-grant';
export type { WaldeGrantedStaff } from './domain/entities/grant/walde-cloud-types';
export type { WaldeStaffNotificationParams } from './domain/entities/staff-notification';
export type { WaldeCloudStaffOperations, WaldeStaffNotificationResolvable } from './domain/ports/in/cloud-walde-staff-operations';
export type { SentStaffNotification } from './domain/ports/out/staff-notification-gateway';
export { WaldeStaffAccessError } from './domain/errors/walde-staff-access-error';
export { WaldeStaffNotificationError } from './domain/errors/walde-staff-notification-error';
export type { WaldeStaffNotificationErrorReason } from './domain/errors/walde-staff-notification-error';

// The usage of runs (#2556): a task declares `WaldeUsage.grant().read()` in its `permissions` and
// reads it through `this.cloud().usage()`, and a person through `admin.usage()`.
export { WaldeUsage } from './domain/entities/grant/walde-usage-grant';
export type { WaldeUsageCapability, WaldeUsageGrant } from './domain/entities/grant/walde-usage-grant';
export type { WaldeGrantedUsage } from './domain/entities/grant/walde-cloud-types';
export type { RunDayUsage, RunModelUsage, RunUsage, RunUsagePage, RunUsageQuery } from './domain/entities/run-usage';
export type { WaldeCloudUsageOperations, WaldeRunUsageResolvable } from './domain/ports/in/cloud-usage-operations';
export { WaldeRunUsageAccessError } from './domain/errors/walde-run-usage-access-error';
export { WaldeRunUsageError } from './domain/errors/walde-run-usage-error';
export type { WaldeRunUsageErrorReason } from './domain/errors/walde-run-usage-error';
export type { AllowedTool, ConnectorEntry, ConnectorToolKey, ConnectorToolLimits } from './domain/entities/connector-use';
export { WaldeParam } from './domain/entities/param-limit';
export type { BoundOperand, LimitOperand, ParamLimit, ParamLimits } from './domain/entities/param-limit';
export type { ConnectorLimit } from './domain/entities/connector-limit-rules';
export type { DeclaredLimit } from './domain/entities/declared-limit-rules';
export type { ConnectorDefinition, ConnectorToolDefinition } from './domain/entities/connector-definition';
export { ConnectorDefinitionReader } from './domain/entities/connector-definition-reader';
export { connectorTaskNameOf, connectorToolLabelOf, connectorToolNameOf } from './domain/entities/connector-naming';
// One side of a schema as JSON Schema, complete (`strict`) or with open parts (`lenient`).
export { MAX_TOOL_JSON_SCHEMA_BYTES, exportJsonSchema } from './domain/entities/json-schema/export-json-schema';
export type {
  JsonSchemaDocument,
  JsonSchemaExport,
  JsonSchemaExportFailure,
  JsonSchemaExportMode,
  JsonSchemaSide,
} from './domain/entities/json-schema/export-json-schema';
// Feeds — the authoring surface (spec issues/2026-12-22-walde-reactivity
// spec-01): a feed is a class extending `WaldeFeed` under
// dev/cloud/src/feeds, and a handler publishes to it through
// `this.cloud().feed(Feed, params)`.
export { WaldeFeed, FEED_MAX_MESSAGE_BYTES } from './domain/entities/feed';
export type {
  WaldeFeedClass,
  WaldeFeedAnyParams,
  WaldeFeedSubscriber,
  WaldeFeedReceipt,
  WaldeFeedParamsOf,
  WaldeFeedMessageOf,
  WaldeFeedMessageInputOf,
} from './domain/entities/feed';
export type { WaldeFeedGrant, WaldeFeedCapability } from './domain/entities/feed-grant';
export type { WaldeGrantedFeed } from './domain/entities/grant/walde-cloud-types';
export type { WaldeFeedOperations, WaldeFeedPublishFuture } from './domain/ports/in/feed-operations';
export { WaldeFeedAccessError } from './domain/errors/walde-feed-access-error';
export { WaldeFeedMessageError } from './domain/errors/walde-feed-message-error';
export { WaldeFeedPublishError } from './domain/errors/walde-feed-publish-error';
export { FeedDefinitionReader, isWaldeFeedClass } from './domain/entities/feed-definition-reader';
export { FeedDefinition } from './domain/entities/feed-definition';
export type { FeedCheck } from './domain/entities/feed-definition';
export { readFeedsModule } from './domain/interactors/cloud/read-feeds-module';
export {
  FEED_GENERATION_SECONDS,
  FEED_RENEWAL_WINDOW_SECONDS,
  FEED_MAX_PARAMS_BYTES,
  canonicalFeedParams,
  feedChannelPath,
  feedGenerationAt,
  feedGenerationEndMs,
  parseFeedChannelPath,
} from './domain/entities/feed-address';
export type { FeedParams, FeedAddress } from './domain/entities/feed-address';
export { FEED_ENVELOPE_VERSION, parseFeedEnvelope } from './domain/entities/feed-envelope';
export type { FeedEnvelope } from './domain/entities/feed-envelope';
export { FEED_TOKEN_VERSION, encodeBase64UrlJson, encodeFeedToken, decodeFeedToken } from './domain/entities/feed-token';
export type { FeedToken } from './domain/entities/feed-token';
export { FEED_GATE_TASK_NAME, FEED_GATE_TASK_KIND } from './domain/entities/feed-gate';
// Feeds, part 2 (spec issues/2026-12-22-walde-reactivity spec-02): a page
// listens through `walde.feed('<name>', params).subscribe(listener)`.
export type { WaldeFeedsRegistry, WaldeFeedName, WaldeFeedParams, WaldeFeedMessage, WaldeNamedFeedParamsArgument } from './domain/entities/feeds-registry';
export type { WaldeFeedSubscription, WaldeFeedState, WaldeFeedSync, WaldeFeedMessageInfo } from './domain/entities/feed-subscription';
export { FrontendFeed } from './infra/futures/frontend-feed';
export { WaldeFeedError, WALDE_FEED_ERROR_REASONS } from './domain/errors/walde-feed-error';
export type { WaldeFeedErrorReason } from './domain/errors/walde-feed-error';

export { readApiPermissions } from './domain/interactors/cloud/read-api-permissions';

// User pools — the authoring surface (spec issues/2026-12-12-walde-user-pools, part 2)
export { WaldeUserPool, userPoolUsername } from './domain/entities/user-pool';
export type {
  WaldeUserPoolClass,
  WaldeUserPoolMfa,
  WaldeUserPoolPasswordPolicy,
  WaldeUserPoolGroupName,
  WaldeUserPoolAttributeValues,
  WaldeUserPoolRegistry,
} from './domain/entities/user-pool';
export type {
  UserPoolName,
  DefaultUserPoolName,
  DefaultUserPoolClass,
  DefaultUserPoolGroups,
  PoolNameForClass,
  UserPoolGroups,
  UserPoolAttributes,
} from './domain/entities/user-pool-auth-types';
export { WaldeUser } from './domain/entities/auth/walde-user';
export type { WaldeAllUsers, WaldeRecipient, WaldeRootUser, WaldeUserByEmail, WaldeUserFromInput, WaldeUserPoolParam } from './domain/entities/auth/walde-user';
export { WaldeAuth } from './domain/entities/auth-rule';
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
} from './domain/entities/auth-rule';
export {
  PUBLIC_CLOUD_API_AUTH_RULE,
  readApiAuth,
  cloudApiAuthPools,
  buildPublicManifestApis,
} from './domain/entities/cloud-api-auth-rule';
export type {
  CloudApiAuthMode,
  CloudApiAuthBranchRule,
  CloudApiAuthBranch,
  CloudApiAuthRule,
  ReadApiAuthPoolEntry,
  ReadApiAuthParams,
  PublicManifestApiAuthEntry,
} from './domain/entities/cloud-api-auth-rule';
export {
  EMPTY_CLOUD_API_AUTH_SUMMARY,
  buildCloudApiAuthSummary,
  renderAuthSummary,
} from './domain/entities/cloud-api-auth-summary';
export type {
  CloudApiAuthSummary,
  CloudApiAuthSummaryEntry,
  BuildCloudApiAuthSummaryInput,
} from './domain/entities/cloud-api-auth-summary';
export type {
  WaldeSignInOutcome,
  AuthResolvableFuture,
  NewPasswordChallengeFuture,
  MfaCodeChallengeFuture,
  MfaSetupCodeChallengeFuture,
} from './domain/entities/auth/sign-in-outcome';
export type { AuthFuture } from './infra/futures/auth-future';
export type {
  AuthUserFuture,
  AuthUserCarrier,
  AuthUserProfileInput,
  AuthUserSignUpResult,
} from './infra/futures/auth-user-future';
export type {
  AuthSessionFuture,
  ChangePasswordFuture,
  SessionMfaFuture,
  SessionMfaCodeFuture,
} from './infra/futures/auth-session-future';
export { WaldeUserGroup } from './domain/entities/user-group';
export { WaldeIdentityProvider } from './domain/entities/identity-provider';
export type {
  WaldeGoogleIdentityProvider,
  WaldeGoogleIdentityProviderOptions,
  WaldeIdentityProviderDefinition,
  WaldeIdentityProviderKind,
  WaldeIdentityProviderSpec,
} from './domain/entities/identity-provider';
export { cognitoDomainPrefix, cognitoRedirectUri } from './domain/entities/resource-names';
export type { WaldeUserGroupDefinition } from './domain/entities/user-group';
export { WaldeUserAttribute } from './domain/entities/user-attribute';
export type {
  WaldeUserAttributeType,
  WaldeUserAttributeDefinition,
} from './domain/entities/user-attribute';
export { UserPoolDefinition } from './domain/entities/user-pool-definition';
export type {
  UserPoolGroupSpec,
  UserPoolAttributeSpec,
  UserPoolDefinitionParams,
} from './domain/entities/user-pool-definition';
export {
  UserPoolDefinitionReader,
  resolveDefaultUserPool,
} from './domain/entities/user-pool-definition-reader';
export type { DefaultUserPoolCandidate } from './domain/entities/user-pool-definition-reader';
export type {
  SiteUserPool,
  SiteUserPoolGroup,
  SiteUserPoolAttribute,
} from './domain/entities/site-user-pool';
export type { ScaffoldedUserPool } from './domain/interactors/workspace/scaffold-user-pool';
export { renderUserPoolRegistries } from './domain/interactors/workspace/render-user-pool-registries';
export type {
  UserPoolRegistryEntry,
  RenderUserPoolRegistriesInput,
  RenderedUserPoolRegistries,
} from './domain/interactors/workspace/render-user-pool-registries';
export { readUserPoolModule } from './domain/interactors/cloud/read-user-pool-module';
export { SiteUserPoolsFuture } from './infra/futures/site-user-pools-future';
export type {
  SiteUserPoolRepository,
  SiteUserSummary,
  SiteUserCreateResult,
  SiteUserPage,
  SiteUserSelector,
} from './domain/ports/out/site-user-pool-repository';
export {
  SiteUserPoolFuture,
  SiteUserPoolUsersFuture,
  SiteUserPoolUserFuture,
  SiteUserPoolUserDraftFuture,
  SiteUserPoolUserGroupFuture,
  SiteUserPoolCreateFuture,
  SiteUserPoolUpdateFuture,
  SiteUserPoolGroupAddFuture,
  SiteUserPoolGroupRemoveFuture,
  SiteUserPoolDisableFuture,
  SiteUserPoolEnableFuture,
  SiteUserPoolResetPasswordFuture,
  SiteUserPoolDeleteFuture,
} from './infra/futures/site-user-pool-future';
export type { SiteUserPoolProfileInput } from './infra/futures/site-user-draft';
// `readTaskDescriptor` is what the push's generated entry calls inside its
// child process for every task file; it rides the same surface.
export { readTaskDescriptor } from './domain/interactors/cloud/read-task-descriptor';
export type { ReadTaskDescriptorOptions } from './domain/interactors/cloud/read-task-descriptor';

// Task error lookup (admin SDK, spec issues/2026-12-16-task-error-lookup)
export type { SiteTaskError } from './domain/entities/site-task-error';
export { TASK_ERROR_ID_PATTERN } from './domain/entities/site-task-error';
export type { SiteTaskErrorRepository } from './domain/ports/out/site-task-error-repository';
export { SiteTaskErrorsFuture } from './infra/futures/site-task-errors-future';
export { SiteTaskErrorFindFuture } from './infra/futures/site-task-error-find-future';

// Store browser (admin SDK, spec issues/2026-12-12-store-browser)
export type { SiteStoreSummary, SiteStoreIndexSummary, SiteStoreIndexStatus, SiteStorePage, SiteStoreDocument } from './domain/entities/site-store';
export type { StoreAdminRepository } from './domain/ports/out/store-admin-repository';
export { SiteStoresFuture } from './infra/futures/site-stores-future';
// File stores, part 3 (spec issues/2026-12-18-file-storage spec-03): the admin chains.
export { SiteFilesFuture } from './infra/futures/site-files-future';
export { SiteFileStoreFuture, SiteFilesListFuture, SiteFileOperationFuture } from './infra/futures/site-file-store-future';
export type { SiteFileStore } from './domain/entities/site-file-store';
export type { SiteFileDownload } from './domain/interactors/site-files/download-site-file';
export type { SiteFilesRepository } from './domain/ports/out/site-files-repository';
export type { ISiteFileTransfer } from './domain/ports/out/site-file-transfer';
export { HttpSiteFilesRepository } from './infra/adapters/repositories/http-site-files-repo';
// The list of a site's feeds (spec issues/2026-12-22-walde-reactivity spec-03).
export { SiteFeedsFuture, SiteFeedsListFuture } from './infra/futures/site-feeds-future';
export type { SiteFeed } from './domain/entities/site-feed';
export type { ISiteFeedsRepository } from './domain/ports/out/site-feeds-repository';
export { HttpSiteFeedsRepository } from './infra/adapters/repositories/http-site-feeds-repo';
// The agents of a site that people can talk with.
export type { ConversationAgentInfo, ConversationRunInfo } from './domain/entities/conversation-agent';
export { SiteAgentsFuture, SiteAgentsListFuture, SiteAgentsOfferFuture } from './infra/futures/site-agents-future';
export type { SiteAgent, SiteAgentsOffer } from './domain/entities/site-agent';
export type { ISiteAgentsRepository } from './domain/ports/out/site-agents-repository';
export { HttpSiteAgentsRepository } from './infra/adapters/repositories/http-site-agents-repo';
// Cases (never mediated): the chains of `site({ id }).cases()` and `.case(...)`, their answers and their refusals.
export { SiteCasesFuture } from './infra/futures/site-cases-future';
export { SiteCaseFuture } from './infra/futures/site-case-future';
export type { CaseChainDependencies } from './infra/futures/site-case-future';
export { CaseExecutionFuture } from './infra/futures/case-execution-future';
export { CaseOperationFuture } from './infra/futures/case-operation-future';
export { WaldeCaseError, CASE_ERROR_REASONS, isWaldeCaseErrorReason } from './domain/errors/walde-case-error';
export type { WaldeCaseErrorReason } from './domain/errors/walde-case-error';
export { WaldeWorkflowError, WORKFLOW_ERROR_REASONS, isWaldeWorkflowErrorReason } from './domain/errors/walde-workflow-error';
export type { WaldeWorkflowErrorReason, WaldeWorkflowIssue } from './domain/errors/walde-workflow-error';
export type {
  CaseAssignee,
  CasePerson,
  CaseRequester,
  CaseResolution,
  CaseStatus,
  CaseUser,
  WaldeCase,
  WaldeCaseWorkflow,
} from './domain/entities/case/walde-case';
export type { CaseAuthor, CaseChannel, WaldeCaseEvent } from './domain/entities/case/walde-case-event';
export type { CaseFileSource, DownloadedCaseFile, OpenedCaseFile, WaldeCaseFile } from './domain/entities/case/walde-case-file';
export type {
  CaseConnectorCallReference,
  WaldeCaseConnectorCall,
  WaldeCaseConnectorCallDetails,
  WaldeCaseConnectorCallOutcome,
  WaldeCaseConnectorCallText,
} from './domain/entities/case/walde-case-connector-call';
export type { WaldeCaseTranscriptEntry, WaldeCaseTranscriptPage } from './domain/entities/case/walde-case-transcript';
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
} from './domain/entities/case/walde-case-execution';
export type { WaldeCaseEventPage, WaldeCasePage } from './domain/entities/case/walde-case-page';
export type { CaseParams } from './domain/entities/case/case-address';
export type { StartedExecution, StartExecutionOnNewCaseParams, StartExecutionParams } from './domain/entities/case/started-execution';
export type { CustomerDeletionParams, StartedCustomerDeletion, WaldeCustomerDeletion } from './domain/entities/case/customer-deletion';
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
} from './domain/entities/case/case-operations';
export type { BlockedExecution, BlockedExecutionsParams, CaseOfExecution, ReleaseBlockedParams, ReleasedExecution } from './domain/entities/case/blocked-execution';
// The versions of the tasks and agents of a site, and the block of one.
export { SiteCloudVersionsFuture } from './infra/futures/site-cloud-versions-future';
export type { SiteVersion, SiteVersionBlock, SiteVersionBlockParams, SiteVersionListParams, SiteVersionRef } from './domain/entities/case/site-version';
export type { SiteVersionsRepository } from './domain/ports/out/site-versions-repository';
export { HttpSiteVersionsRepository } from './infra/adapters/repositories/http-site-versions-repo';
// The workflow API (never mediated): the chains of `site({ id }).workflows()` and `.workflow({ name })`, and their answers.
export { SiteWorkflowsFuture } from './infra/futures/site-workflows-future';
export { SiteWorkflowFuture } from './infra/futures/site-workflow-future';
export type { SiteWorkflowPlace } from './infra/futures/site-workflow-future';
export type { SiteWorkflowsRepository } from './domain/ports/out/site-workflows-repository';
export { HttpSiteWorkflowsRepository } from './infra/adapters/repositories/http-site-workflows-repo';
export type {
  WaldeCountedRuns,
  WaldeRunFigures,
  WaldeStepFigures,
  WaldeWorkflowChanges,
  WaldeWorkflowStepChange,
  WaldeWorkflowStepDifference,
  WaldeWorkflowSummary,
  WaldeWorkflowVersionSummary,
} from './domain/entities/workflow/walde-workflow-summary';
export type {
  WaldeWorkflowDefinition,
  WaldeWorkflowDefinitionStep,
  WaldeWorkflowStepAgent,
  WaldeWorkflowStepTask,
  WaldeWorkflowVersionDefinition,
} from './domain/entities/workflow/walde-workflow-definition';
export type { WaldeWorkflowRun, WaldeWorkflowRunCase, WaldeWorkflowRunGroup, WaldeWorkflowRunStep } from './domain/entities/workflow/walde-workflow-run';
export type { WorkflowOperations, WorkflowPageParams, WorkflowRunsParams, WorkflowVersionParams } from './domain/entities/workflow/workflow-operations';
export type { CaseAdminRepository } from './domain/ports/out/case-admin-repository';
export { HttpCaseAdminRepository } from './infra/adapters/repositories/http-case-admin-repo';
export {
  SiteChartsFuture,
  SiteChartFuture,
  SiteChartBookFuture,
  SiteAccountFuture,
  SiteAccountPropertiesFuture,
  SiteAccountListFuture,
  SiteChartOperationFuture,
} from './infra/futures/site-charts-future';
export {
  SiteLedgersFuture,
  SiteLedgerFuture,
  SiteLedgerBookFuture,
  SiteLedgerBooksFuture,
  SiteLedgerAuditFuture,
} from './infra/futures/site-ledgers-future';
export { LedgerFuture, LedgerBookFuture, LedgerEntriesFuture, LedgerBooksFuture, LedgerOperationFuture, LedgerPageFuture, LedgerRangeFuture } from './infra/futures/ledger-future';
export { SiteStoresListFuture } from './infra/futures/site-stores-list-future';
export { SiteStoreFuture } from './infra/futures/site-store-future';
export { SiteStoreScanFuture } from './infra/futures/site-store-scan-future';
export { SiteStorePutFuture } from './infra/futures/site-store-put-future';
export { SiteStoreItemFuture } from './infra/futures/site-store-item-future';
export { SiteStoreItemGetFuture } from './infra/futures/site-store-item-get-future';
export { SiteStoreItemDeleteFuture } from './infra/futures/site-store-item-delete-future';

// Cloud code futures: the task push, and the Cloud API push that delegates to it
export { SiteCloudFuture } from './infra/futures/site-cloud-future';
export { SiteCloudTasksFuture } from './infra/futures/site-cloud-tasks-future';
export type { SiteCloudTasksDirectoriesParams, SiteCloudTasksFileParams } from './infra/futures/site-cloud-tasks-future';
export { SiteCloudTasksDirectoryFuture } from './infra/futures/site-cloud-tasks-directory-future';
export { SiteCloudTaskFileFuture } from './infra/futures/site-cloud-task-file-future';
export { SiteCloudTasksPushFuture, type SiteCloudTasksPushOptions } from './infra/futures/site-cloud-tasks-push-future';
export { SiteCloudApiFuture } from './infra/futures/site-cloud-api-future';
export { SiteCloudApiFileFuture } from './infra/futures/site-cloud-api-file-future';
export { SiteCloudApiDirectoryFuture } from './infra/futures/site-cloud-api-directory-future';
export { SiteCloudApiPushFuture } from './infra/futures/site-cloud-api-push-future';
export type {
  CloudTaskSourceFile,
  TaskSourceKind,
  CloudTaskDescriptor,
  CloudApiDescriptor,
  CloudTaskTriggerDescriptor,
  CloudDescriptor,
} from './domain/ports/out/cloud-descriptor-runner';

// Brief domain types
export { Brief, BriefEvent } from './domain/entities/brief';
export type { BriefEnvelope, BriefState, SectionKey, BriefComment, Mockup, MockupState, BriefAsset, AssetSource, BriefEventType, CostEstimateAddPayload, ImplementationOutcome, ImplementationStartedPayload, ImplementationTimeoutPayload, ImplementationCompletedPayload } from './domain/entities/brief';
export { Estimate, EstimateEvent } from './domain/entities/estimate';
export type { EstimateEnvelope, EstimateState, EstimateCadence, EstimateRiskLevel, EstimateInclusion, EstimateComment, EstimateEditPayload, EstimateCommentAddPayload, EstimateEventType, EstimateRequirementEntry, EstimateScopeModule, EstimateModuleRisk, EstimateLifecyclePhase, EstimateFinancialLine } from './domain/entities/estimate';
export type { Share, ShareCreationResult, ShareResourceType, ShareAuthor } from './domain/entities/share';
export { SharesFuture, CreateShareFuture, GetShareFuture, RevokeShareFuture } from './infra/futures/shares-future';
export type { TenantProfile, UserProfile, SessionContext, BusinessAgentEntry, ConversationWorkflowEntry, ProfileOperationAuthor } from './domain/entities/profile';
export { TenantFuture, TenantUserFuture } from './infra/futures/tenant-future';
export { TenantProfileFuture, GetTenantProfileFuture, SetTenantProfileFuture } from './infra/futures/tenant-profile-future';
export { UserProfileFuture, GetUserProfileFuture, SetUserProfileFuture } from './infra/futures/user-profile-future';
export { SessionContextFuture, GetSessionContextFuture } from './infra/futures/session-context-future';
export type { UsageAllowances, UsageAllowanceBasis, UsageAllowanceItem, UsageSummary, UsagePlatformCategory, UsageQuantities, UsageAgentLine, UsageProjectItem, UsageProjectLine, UsageWorkflowLine, UsageBreakdown, UsageBreakdownInput } from './domain/entities/usage';
export { RunUsageFuture, UsageFuture, UsageSummaryFuture, UsageBreakdownFuture } from './infra/futures/usage-future';
export { MockupHtmlFuture } from './infra/futures/mockup-html-future';
export { AssetBytesFuture } from './infra/futures/asset-bytes-future';
export { BriefAssetDownloadFuture } from './infra/futures/brief-asset-download-future';
export type { BriefAssetDownloadResult } from './infra/futures/brief-asset-download-future';
export { BriefAssetUploadFuture } from './infra/futures/brief-asset-upload-future';
export type { BriefAssetUploadResult } from './infra/futures/brief-asset-upload-future';

// Asset previews — the derived renditions of a PDF asset and the public asset
// manifest that describes them (spec issues/2026-12-03-pdf-preview-auto-generation).
// Types only: the surface is the futures `walde.asset(source)`, `walde.assets()`
// and `site({ id }).asset({ key })` expose, each ending in `resolve()`.
export type { AssetPreview, AssetPreviews, AssetPreviewBox, AssetKeySource } from './domain/entities/asset-preview';
export type { AssetManifest, AssetManifestEntry, AssetPreviewState, AssetPreviewReason, AssetPreviewRendition } from './domain/entities/asset-manifest';
export type { AssetManifestFuture } from './infra/futures/asset-manifest-future';
export type { AssetPreviewFuture, AssetPreviewsFuture } from './infra/futures/asset-preview-future';
export type { FrontendAssetFuture } from './infra/futures/frontend-asset-future';

// Knowledge Base read-path types
export { KnowledgeBaseFuture, KnowledgeBaseSearchFuture, KnowledgeBaseFetchFuture, KnowledgeBaseAssetListFuture, KnowledgeBaseAssetDownloadFuture,   KnowledgeBaseAttachmentDownloadFuture, KnowledgeBaseAttachmentSplitFuture, KnowledgeBaseAttachmentViewFuture } from './infra/futures/knowledge-base-future';
export type {
  KnowledgeBaseMatch,
  KnowledgeBaseObjectReference,
  KnowledgeBaseFetchResult,
  KnowledgeBaseStructure,
  KnowledgeBaseFolder,
  KnowledgeBaseCustomLabel,
  KnowledgeBaseFolderItem,
  KnowledgeBaseCatalogRecord,
  KnowledgeBaseThingVersion,
  KnowledgeBaseWriteItem,
  KnowledgeBaseWriteResult,
  KnowledgeBaseWriteInlineItem,
  KnowledgeBaseAsset,
  KnowledgeBaseAssetBytes,
  KnowledgeBaseAssetDownloadResult,
  KnowledgeBaseAttachmentUpload,
  KnowledgeBaseAttachmentDownload,
  KnowledgeBaseAttachmentSplit,
  KnowledgeBaseAttachmentSplitPiece,
  KnowledgeBaseAttachmentSplitTile,
  KnowledgeBaseAttachmentSplitImageManifest,
  KnowledgeBaseAttachmentSplitPdfPage,
  KnowledgeBaseAttachmentSplitPdfManifest,
  KnowledgeBaseAttachmentView,
  KnowledgeBaseAttachmentViewPart,
  KnowledgeBaseAttachmentViewRequest,
} from './domain/entities/knowledge-base';
export type { KnowledgeBaseRepository } from './domain/ports/out/knowledge-base-repository';

// Formats
export {
  FormatsFuture,
  FormatsListFuture,
  FormatsCreateFuture,
  FormatsGetFuture,
  FormatsEditFuture,
  FormatsDeleteFuture,
} from './infra/futures/formats-future';
export type { FormatRepository } from './domain/ports/out/format-repository';

// Background task types
export type { BackgroundTaskAgent, ChatAttachment, ContextItem, OpeningDisplay, ChatAttachmentStatusData, ChatCostEstimateData, BriefTodosData } from '@walde.ai/ws-protocol';

// Interfaces
export type { CredentialsProvider } from './domain/ports/out/credentials-provider';
export type { CredentialsFailure, CredentialsFailureCode, CredentialsResult } from './domain/entities/credentials-failure';
export type { TokenProvider } from './domain/ports/in/token-provider';
export type { WorkspaceConfigRepo } from './domain/ports/out/workspace-config-repo';
export type { CertificateAssociationsResult, CertificateAssociation, CertificateAssociationReason } from './domain/ports/out/site-repository';
export type { S3ClientFactory } from './domain/ports/out/s3-client-factory';

// Infrastructure
export { FileWorkspaceConfigRepo } from './infra/adapters/repositories/file-workspace-config-repo';
export { AdminHttpClient } from './infra/adapters/admin-http-client';
export { DefaultTokenProvider } from './infra/adapters/default-token-provider';
export { ApiClient } from './infra/adapters/api-client';
export { AwsS3ClientFactory } from './infra/adapters/aws-s3-client-factory';

// Development/Testing
export { S3MockClient } from './dev/s3-mock-client';
export { S3MockClientFactory } from './dev/s3-mock-client-factory';
export { MockCredentialsProvider } from './dev/mock-credentials-provider';

// Error types
export { WaldeError } from './domain/errors/walde-error';
export { WaldeUserError } from './domain/errors/walde-user-error';
export { WaldeSystemError } from './domain/errors/walde-system-error';
export { WaldeValidationError } from './domain/errors/walde-validation-error';
export { WaldeAuthenticationError } from './domain/errors/walde-authentication-error';
export { WaldeAuthFlowError } from './domain/errors/walde-auth-flow-error';
export type { WaldeAuthFlowErrorReason } from './domain/errors/walde-auth-flow-error';
export { WaldeForbiddenError } from './domain/errors/walde-forbidden-error';
export { WaldeToolError } from './domain/errors/walde-tool-error';
export { WaldeConfigurationError } from './domain/errors/walde-configuration-error';
export { WaldeUsageError } from './domain/errors/walde-usage-error';
export { WaldeNetworkError } from './domain/errors/walde-network-error';
export { WaldeLocalError } from './domain/errors/walde-local-error';
export { WaldeUnexpectedError } from './domain/errors/walde-unexpected-error';

// Notification system (backend event bus) — pure domain symbols only.
// MakeWaldeCloud and SnsEventPublisher are node-only (AWS SDK / process.env)
// and are exported from src/node.ts instead.
export { NotificationTarget } from './domain/entities/notification-target';
export { WaldeCloudEvent } from './domain/entities/walde-cloud-event';
export type {
  WaldeCloudEventEnvelope,
  NotificationAdminData,
} from './domain/entities/walde-cloud-event';
export {
  EVENT_ENVELOPE_VERSION,
  NOTIFICATION_ADMIN_OP,
  SCHEDULE_TICK_OP,
  SITE_TARGET_PREFIX,
  WALDE_PROBE_ATTRIBUTE,
} from './domain/entities/walde-cloud-event';
export { RESERVED_OP_PREFIXES } from './domain/entities/walde-event';
export type { IEventPublisher } from './domain/ports/out/event-publisher';
export type { TokenRefreshProvider } from './domain/ports/out/token-refresh-provider';

// Browser-safe Cognito token refresh (the AWS-SDK-backed node twin lives in
// src/node.ts's graph via CognitoTokenRefreshProvider consumers). Exported
// from the shared barrel so every entry condition of this package — node,
// browser, browser-admin — reaches the class through its own barrel.
export { BrowserCognitoTokenRefreshProvider } from './infra/adapters/browser-cognito-token-refresh-provider';

// The run-token refresh contract (agent chat session recovery): the platform
// refresh route's client half, and the credentials-kind dispatch
// MakeWaldeAdmin backfills its refresh provider with.
export { RunTokenRefreshProvider } from './infra/adapters/run-token-refresh-provider';
export { AutoTokenRefreshProvider } from './infra/adapters/auto-token-refresh-provider';

// Google sign-in of a federated user pool
export type {
  GoogleAuthFuture,
  GoogleSignInFuture,
  GoogleCompleteSignInFuture,
  GoogleAvailableFuture,
  GoogleSignInOptions,
} from './infra/futures/google-auth-future';
export type { CompletedGoogleSignIn } from './domain/interactors/auth/complete-google-sign-in';
export type { UserPoolFederationConfig } from './domain/entities/auth/user-pool-config';

// Presets: the preset base and reader the
// push's generated descriptor entry and bundle entries call, the native auth
// preset, and the helpers those entries share with the readers.
export { WaldePreset, WALDE_PRESET_CHECK } from './domain/entities/preset';
export type { WaldePresetClass, WaldePresetApiClass, WaldePresetApi } from './domain/entities/preset';
export {
  PresetDefinition,
  PresetDefinitionReader,
  readPresetModule,
  presetApiClass,
  collectProjectUserPools,
} from './domain/entities/preset-definition-reader';
export type { PresetApiDefinition } from './domain/entities/preset-definition-reader';
export {
  WaldeAuthPreset,
  WALDE_AUTH_PRESET_DEFAULT_POOL_NAME,
  WaldeAuthMeApi,
} from './presets/auth';
export type {
  WaldeAuthMe,
  WaldeAuthMeApiClass,
  WaldeAuthPresetBuiltUserPool,
  WaldeAuthPresetPoolSettingName,
  WaldeAuthPresetUserPool,
} from './presets/auth';
export { linkedProvidersFromIdentities } from './domain/entities/identity-provider';
export { claimCloudName } from './domain/interactors/cloud/claim-cloud-name';
export {
  readStoreModuleWithClass,
  readPresetStore,
} from './domain/interactors/cloud/read-store-module';
export { readPresetUserPool, userPoolDescriptorOf } from './domain/interactors/cloud/read-user-pool-module';
export type { PresetApiRegistryEntry, UserPoolRegistryPresetSource } from './domain/interactors/workspace/render-user-pool-registries';
export type { CloudPresetApiSource, CloudPresetUserPoolSource } from './domain/ports/out/cloud-descriptor-runner';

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
} from './domain/entities/billing';
export { WaldeWorkflowRequestError } from './domain/errors/walde-workflow-request-error';
export type { ChatCallLine, ReconnectVoiceCallInput, StartedVoiceCall, StartVoiceCallInput, VoiceCall, VoiceCallDetail, VoiceCallLine, VoiceCallPreparation, VoiceCallTarget } from './domain/entities/voice-call';
export { WaldeCallError, WALDE_CALL_ERROR_REASONS, isWaldeCallErrorReason } from './domain/errors/walde-call-error';
export type { WaldeCallErrorReason } from './domain/errors/walde-call-error';
export { CallFuture, CallOperationFuture, CallsFuture } from './infra/futures/calls-future';
export type { VoiceCallsRepository } from './domain/ports/out/voice-calls-repository';
export { HttpVoiceCallsRepository, CALLS_UNSUPPORTED_MESSAGE } from './infra/adapters/repositories/http-voice-calls-repo';
export { WaldeBillingError, WALDE_BILLING_ERROR_REASONS, isWaldeBillingErrorReason } from './domain/errors/walde-billing-error';
export type { WaldeBillingErrorReason } from './domain/errors/walde-billing-error';
export { mintBillingRequestId, BILLING_REQUEST_ID_PATTERN, BILLING_INVOICES_MAX_LIMIT } from './infra/futures/billing-params';
export { BillingFuture, BillingStatusFuture, BillingCatalogFuture, BillingDetailsFuture, BillingQuoteFuture, BillingPlanFuture, BillingCreditsFuture, BillingPaymentFuture, BillingPaymentMethodFuture, BillingInvoicesFuture, BillingInvoiceFuture, BillingOperationFuture } from './infra/futures/billing-future';
export type { BillingRepository } from './domain/ports/out/billing-repository';
export { HttpBillingRepository, BILLING_UNSUPPORTED_MESSAGE, BILLING_FORBIDDEN_MESSAGE } from './infra/adapters/repositories/http-billing-repo';
export type { AutoTopUp, AutoTopUpState, AutoTopUpSettings, AutoTopUpSettingsInput, AutoTopUpFailureReason } from './domain/entities/auto-top-up';
export { AutoTopUpFuture, AutoTopUpGetFuture, AutoTopUpSetFuture } from './infra/futures/auto-top-up-future';
export type { AutoTopUpRepository } from './domain/ports/out/auto-top-up-repository';
export { HttpAutoTopUpRepository } from './infra/adapters/repositories/http-auto-top-up-repo';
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
} from './domain/entities/billing-standing';
export { BillingStandingFuture } from './infra/futures/billing-standing-future';
export { BillingSettleFuture, BillingSettlePreviewFuture, BillingSettlePayFuture } from './infra/futures/billing-settle-future';
export { AgentAvailabilityFuture } from './infra/futures/agent-availability-future';
export type { BillingStandingRepository } from './domain/ports/out/billing-standing-repository';
export { HttpBillingStandingRepository } from './infra/adapters/repositories/http-billing-standing-repo';

// Open items — what waits for a person, admin.openItems().list() (spec issues/2026-12-22-hub-ux, spec-05); never mediated
export type { OpenItem, DeploymentFailedOpenItem, GitHubAttentionOpenItem, GitHubAttentionState, WhatsAppAttentionOpenItem, WhatsAppAttentionReason, StripeAttentionOpenItem } from './domain/entities/open-item';

// The signed-in person's own record — admin.me(); never mediated
export type { Me, PersonName } from './domain/entities/me';
export { MeFuture, MeOperationFuture } from './infra/futures/me-future';
export { WaldeMeError, WALDE_ME_ERROR_CODES, isWaldeMeErrorCode } from './domain/errors/walde-me-error';
export type { WaldeMeErrorCode } from './domain/errors/walde-me-error';
export type { MeRepository } from './domain/ports/out/me-repository';
export { HttpMeRepository, ME_UNSUPPORTED_MESSAGE } from './infra/adapters/repositories/http-me-repo';
export { OwnAccess } from './domain/entities/own-access';

// The people of the account and what each may do — admin.members() and admin.member({ email }); never mediated
export { PROJECT_PERMISSIONS, ACCOUNT_PERMISSIONS, PROJECT_ROLES } from './domain/entities/member-permissions';
export type { ProjectPermission, AccountPermission, ProjectRole } from './domain/entities/member-permissions';
export type { Member, InvitedMember, MemberInvitation, MemberAccess, MemberAccessInput, AccessLine, AccessLineInput } from './domain/entities/member';
export { MembersFuture } from './infra/futures/members-future';
export { MemberFuture, MemberProjectFuture, MemberEveryProjectFuture, MemberAccountFuture, MemberOperationFuture } from './infra/futures/member-future';
export { WaldeMemberError, WALDE_MEMBER_ERROR_REASONS, isWaldeMemberErrorReason } from './domain/errors/walde-member-error';
export type { WaldeMemberErrorReason } from './domain/errors/walde-member-error';
export type { MembersRepository, StatedAccess, StatedAccessLine } from './domain/ports/out/members-repository';
export { HttpMembersRepository, MEMBERS_UNSUPPORTED_MESSAGE } from './infra/adapters/repositories/http-members-repo';

// The linked accounts — admin.linkedAccounts() and admin.linkedAccount({ channel, accountId }); never mediated
export type { DefaultAgentSetting, LinkedAccount, LinkedAccountKey, LinkedAccountPolicy, LinkedAccountRouting } from './domain/entities/linked-account';
export { LinkedAccountFuture, LinkedAccountOperationFuture, LinkedAccountsFuture } from './infra/futures/linked-accounts-future';
export { WaldeLinkedAccountError, WALDE_LINKED_ACCOUNT_ERROR_REASONS, isWaldeLinkedAccountErrorReason } from './domain/errors/walde-linked-account-error';
export type { WaldeLinkedAccountErrorReason } from './domain/errors/walde-linked-account-error';
export type { LinkedAccountsRepository } from './domain/ports/out/linked-accounts-repository';
export { HttpLinkedAccountsRepository, LINKED_ACCOUNTS_UNSUPPORTED_MESSAGE } from './infra/adapters/repositories/http-linked-accounts-repo';

// The Inbox — admin.inbox() and the pages of admin.chats({ limit, cursor, query }); never mediated
export type { InboxNote, InboxNoteDetail, InboxNotesPage } from './domain/entities/inbox-note';
export type { ChatsPage } from './domain/entities/chats-page';
export type { ListPageInput } from './domain/entities/list-page';
export { OpenItemsFuture, OpenItemsListFuture } from './infra/futures/open-items-future';
export type { OpenItemsRepository } from './domain/ports/out/open-items-repository';
export { HttpOpenItemsRepository } from './infra/adapters/repositories/http-open-items-repo';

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
} from './domain/entities/github';
export { WaldeGithubError, WALDE_GITHUB_ERROR_REASONS, isWaldeGithubErrorReason } from './domain/errors/walde-github-error';
export type { WaldeGithubErrorReason } from './domain/errors/walde-github-error';
export { GitHubFuture, GitHubOperationFuture, GitHubAuthorizationFuture, GitHubInstallationsFuture, GitHubInstallationFuture, GitHubRepositoriesFuture } from './infra/futures/github-future';
export { ProjectGitHubFuture } from './infra/futures/project-github-future';
export type { GitHubIntegrationRepository } from './domain/ports/out/github-integration-repository';
export { HttpGitHubRepository, GITHUB_UNSUPPORTED_MESSAGE } from './infra/adapters/repositories/http-github-repo';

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
} from './domain/entities/whatsapp';
export { formatPhoneNumber } from './domain/entities/phone-number';
export { WaldeWhatsAppError, WALDE_WHATSAPP_ERROR_REASONS, isWaldeWhatsAppErrorReason } from './domain/errors/walde-whatsapp-error';
export type { WaldeWhatsAppErrorReason } from './domain/errors/walde-whatsapp-error';
export { WhatsAppFuture, WhatsAppNumbersFuture, WhatsAppNumberFuture, WhatsAppNumberTemplatesFuture, WhatsAppOperationFuture, ProjectWhatsAppFuture, StageWhatsAppFuture } from './infra/futures/whatsapp-future';
export type { WhatsAppRepository } from './domain/ports/out/whatsapp-repository';
export { HttpWhatsAppRepository, WHATSAPP_UNSUPPORTED_MESSAGE } from './infra/adapters/repositories/http-whatsapp-repo';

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
} from './domain/entities/stripe-connection';
export { WaldeStripeError, WALDE_STRIPE_ERROR_REASONS, isWaldeStripeErrorReason } from './domain/errors/walde-stripe-error';
export type { WaldeStripeErrorReason } from './domain/errors/walde-stripe-error';
export { StripeFuture, StripeConnectionsFuture, StripeConnectionFuture, StripeOperationFuture, ProjectStripeFuture, StageStripeFuture } from './infra/futures/stripe-future';
export type { StripeRepository } from './domain/ports/out/stripe-repository';
export { HttpStripeRepository, STRIPE_UNSUPPORTED_MESSAGE } from './infra/adapters/repositories/http-stripe-repo';
