// Browser consumer exports (no admin / no Cognito dependencies)
export { MakeWalde } from './sdk/make-walde';
export type { WaldeConfig } from './sdk/make-walde';
export type { WaldeAuthStorage } from './sdk/domain/ports/out/auth-storage';
export type { WaldeFuture } from './sdk/infra/futures/walde-future';

// Tasks — exported from browser.ts because WaldeTask, WaldeApi and
// WaldeApiRegistry have no Node.js dependencies; users extend them in cloud
// code but the classes themselves are safe for any compilation context.
export { WaldeTask } from './sdk/domain/entities/task';
export { WaldeApi } from './sdk/domain/entities/api';
// Tools: the class an agent's function extends, browser-safe as a task is.
export { WaldeTool } from './sdk/domain/entities/tool';
export type { WaldeOptionalTool } from './sdk/domain/entities/tool';
export { WaldeModel } from './sdk/domain/entities/model-capability';
export type { WaldeModelCapability } from './sdk/domain/entities/model-capability';
export { WaldeFileView } from './sdk/domain/entities/file-view';
export type { WaldeFileViewRequirement } from './sdk/domain/entities/file-view';
export type { WaldeToolListEntry } from './sdk/domain/entities/tool-list-entry';
export { WaldeInbox } from './sdk/domain/entities/inbox';
export type { WaldeNoteRecipient, WaldePlatformTool } from './sdk/domain/entities/inbox';
export { WaldeSkill } from './sdk/domain/entities/skill';
export type { WaldeSkillFile } from './sdk/domain/entities/skill';
// Connectors: the class whose tools reach an external service, browser-safe as a task is.
export { WaldeConnector } from './sdk/domain/entities/connector';
export { ConnectorUse } from './sdk/domain/entities/connector-use';
export { ChannelConnectorUse, WaldeChannelConnector, WaldeHub, WaldeTelegram, WaldeWhatsApp } from './sdk/domain/entities/channel-connectors';
export type { AllowedMessage, ChannelMessageLimits, ConversationChannel, WaldeWhatsAppUseOptions } from './sdk/domain/entities/channel-connectors';
// The events of the WhatsApp numbers that a business connects: `WaldeWhatsApp.Message` and `WaldeWhatsApp.Status`.
export type {
  WaldeWhatsAppButton, WaldeWhatsAppContact, WaldeWhatsAppCustomer, WaldeWhatsAppCustomerMessage, WaldeWhatsAppCustomerMessageType, WaldeWhatsAppDeliveryError,
  WaldeWhatsAppDeliveryErrorReason, WaldeWhatsAppDeliveryStatus, WaldeWhatsAppMedia, WaldeWhatsAppMessageStatus, WaldeWhatsAppNumberRef, WaldeWhatsAppTranscription,
} from './sdk/domain/entities/whatsapp-events';
// WhatsApp in cloud code (#2088): a task declares `WaldeWhatsApp.grant().send()` in its
// `permissions` and answers through `this.cloud().whatsapp()`.
export type { WaldeWhatsAppCapability, WaldeWhatsAppGrant } from './sdk/domain/entities/grant/whatsapp-grant';
export type { WaldeGrantedWhatsApp } from './sdk/domain/entities/grant/walde-cloud-types';
export type { WaldeWhatsAppButtonsParams, WaldeWhatsAppDocumentParams, WaldeWhatsAppImageParams, WaldeWhatsAppReplyButton } from './sdk/domain/entities/whatsapp-content';
export type {
  WaldeCloudWhatsAppOperations, WaldeWhatsAppMediaOperations, WaldeWhatsAppReceivedOperations, WaldeWhatsAppRecipientOperations, WaldeWhatsAppResolvable, WhatsAppNumberParams,
} from './sdk/domain/ports/in/cloud-whatsapp-operations';
export type { SentWhatsAppMessage, WhatsAppMediaFile } from './sdk/domain/ports/out/whatsapp-gateway';
export { WaldeWhatsAppAccessError } from './sdk/domain/errors/walde-whatsapp-access-error';
// Stripe in cloud code (#2090): a task declares `WaldeStripe.grant().write()` in its
// `permissions` and calls Stripe's own client, `this.cloud().stripe(Stripe)`.
export { WaldeStripe } from './sdk/domain/entities/stripe';
export type { WaldeStripeEvent } from './sdk/domain/entities/stripe-events';
export type { WaldeStripeEventType } from './sdk/domain/entities/walde-cloud-event';
export type { WaldeStripeCapability, WaldeStripeGrant } from './sdk/domain/entities/grant/stripe-grant';
export type { WaldeGrantedStripeAccount } from './sdk/domain/entities/grant/walde-cloud-types';
export type { WaldeStripeCode } from './sdk/domain/entities/stripe/stripe-answer';
export type { WaldeCloudStripeAccountOperations, WaldeStripeClass, WaldeStripeResolvable } from './sdk/domain/ports/in/cloud-stripe-operations';
export type { WaldeStripeAccountDetails } from './sdk/domain/ports/out/stripe-gateway';
export { WaldeStripeAccessError } from './sdk/domain/errors/walde-stripe-access-error';
// Walde's staff in cloud code (#2486): a task declares `WaldeStaff.grant().notify()` in its
// `permissions` and turns to them through `this.cloud().waldeStaff()`.
export { WaldeStaff } from './sdk/domain/entities/grant/walde-staff-grant';
export type { WaldeStaffCapability, WaldeStaffGrant } from './sdk/domain/entities/grant/walde-staff-grant';
export type { WaldeGrantedStaff } from './sdk/domain/entities/grant/walde-cloud-types';
export type { WaldeStaffNotificationParams } from './sdk/domain/entities/staff-notification';
export type { WaldeCloudStaffOperations, WaldeStaffNotificationResolvable } from './sdk/domain/ports/in/cloud-walde-staff-operations';
export type { SentStaffNotification } from './sdk/domain/ports/out/staff-notification-gateway';
export { WaldeStaffAccessError } from './sdk/domain/errors/walde-staff-access-error';
export { WaldeStaffNotificationError } from './sdk/domain/errors/walde-staff-notification-error';
export type { WaldeStaffNotificationErrorReason } from './sdk/domain/errors/walde-staff-notification-error';

// The usage of runs (#2556): a task declares `WaldeUsage.grant().read()` in its `permissions` and
// reads it through `this.cloud().usage()`, and a person through `admin.usage()`.
export { WaldeUsage } from './sdk/domain/entities/grant/walde-usage-grant';
export type { WaldeUsageCapability, WaldeUsageGrant } from './sdk/domain/entities/grant/walde-usage-grant';
export type { WaldeGrantedUsage } from './sdk/domain/entities/grant/walde-cloud-types';
export type { RunDayUsage, RunModelUsage, RunUsage, RunUsagePage, RunUsageQuery } from './sdk/domain/entities/run-usage';
export type { WaldeCloudUsageOperations, WaldeRunUsageResolvable } from './sdk/domain/ports/in/cloud-usage-operations';
export { WaldeRunUsageAccessError } from './sdk/domain/errors/walde-run-usage-access-error';
export { WaldeRunUsageError } from './sdk/domain/errors/walde-run-usage-error';
export type { WaldeRunUsageErrorReason } from './sdk/domain/errors/walde-run-usage-error';
export type { ConnectorEntry, ConnectorToolKey, ConnectorToolLimits } from './sdk/domain/entities/connector-use';
// What a call of a connector's tool may contain, for the second argument of `allow`.
export { WaldeParam } from './sdk/domain/entities/param-limit';
export type { BoundOperand, LimitOperand, ParamLimit, ParamLimits } from './sdk/domain/entities/param-limit';
export type { ConnectorRun, ConnectorToolContext, WaldeConnectorTool, WaldeConnectorToolDeclaration } from './sdk/domain/entities/connector';
export { WaldeAgent } from './sdk/domain/entities/agent';
export { WaldeAgentProfile } from './sdk/domain/entities/agent-profile';
export type { WaldeAgentChat } from './sdk/domain/entities/agent-profile';
export type { WaldeAgentVoice } from './sdk/domain/entities/agent-voice';
export { WaldeAgentStep } from './sdk/domain/entities/agent-step';
// The first message of a step's run, which Walde's container writes and `walde agent check` shows.
export { MAX_AGENT_STEP_INPUT_LENGTH } from './sdk/domain/entities/agent-limits';
export { composeGoalMessage } from './sdk/domain/entities/goal-message';
export type { WaldeRunPerson, WaldeToolContext, WaldeToolRun } from './sdk/domain/entities/tool-context';
export type { NewWaldeToolFile, WaldeToolFile, WaldeToolFiles } from './sdk/domain/entities/tool-files';
// Workflows: the classes a workflow is written with, browser-safe as a task is.
export { WaldeStep } from './sdk/domain/entities/workflow/walde-step';
export type {
  WaldeForEachStep, WaldeStepClass, WaldeStepCollection, WaldeStepDeclaration, WaldeStepLoop, WaldeStepOptions, WaldeWait, WaldeWaitStep, WaldeWaitStepOptions, WaldeWorkflowStep,
  WorkflowListCallback, WorkflowTimeCallback,
} from './sdk/domain/entities/workflow/walde-step';
export { WaldeCallbackStep } from './sdk/domain/entities/workflow/walde-callback-step';
export type { WaldeCompletionToken } from './sdk/domain/entities/workflow/completion-token';
export { WaldeHumanStep } from './sdk/domain/entities/workflow/walde-human-step';
export type { WaldeHumanQuestion, WaldeHumanRecipient, WaldeHumanReplyPart } from './sdk/domain/entities/workflow/walde-human-step';
export { Retry } from './sdk/domain/entities/workflow/retry';
export type { RetryPolicy } from './sdk/domain/entities/workflow/retry';
export { WaldeTransition } from './sdk/domain/entities/workflow/walde-transition';
export type { WaldeAnyStepOrigin, WaldeTransitionOrigin, WaldeTransitionRow, WaldeTransitionTargets } from './sdk/domain/entities/workflow/walde-transition';
export { WaldeWorkflow } from './sdk/domain/entities/workflow/walde-workflow';
export type { WaldeWorkflowClass, WorkflowUpgradePolicy } from './sdk/domain/entities/workflow/walde-workflow';
export { WaldeWorkflowVersion } from './sdk/domain/entities/workflow/walde-workflow-version';
export type { WaldeWorkflowVersionClass, WaldeWorkflowVersionState } from './sdk/domain/entities/workflow/walde-workflow-version';
export type { WaldeWorkflowVersionChain, WaldeWorkflowVersionsFactory } from './sdk/domain/entities/workflow/workflow-version-chain';
export type { WaldeConversationFile, WaldeConversationRequest } from './sdk/domain/entities/workflow/conversation-request';
export type { WaldeWhatsAppFile, WaldeWhatsAppMessage } from './sdk/domain/entities/workflow/whatsapp-message';
export type { WorkflowCondition, WorkflowConditionNode, WorkflowStateReference } from './sdk/domain/entities/workflow/workflow-condition';
// WhatsApp templates: the class a project declares one with.
export { WaldeWhatsAppTemplate } from './sdk/domain/entities/whatsapp-template';
export type { WaldeWhatsAppTemplateClass } from './sdk/domain/entities/whatsapp-template';
export type { WaldeWhatsAppTemplateParams } from './sdk/domain/entities/whatsapp-template-message';
// Case categories: the class a project declares them with, browser-safe as a workflow is.
export { WaldeCaseCategories } from './sdk/domain/entities/case/case-categories';
export type { WaldeCaseCategoriesClass } from './sdk/domain/entities/case/case-categories';
export type { WaldeCaseCategoriesRegistry, WaldeCaseCategory } from './sdk/domain/entities/case/case-categories-registry';
// Cases in cloud code (#2074): a task declares `WaldeCases.grant()` in its
// `permissions` and works through `this.cloud().cases()` and `.case(...)`.
export { WaldeCases } from './sdk/domain/entities/grant/case-grant';
export type { WaldeCaseCapability, WaldeCaseGrant } from './sdk/domain/entities/grant/case-grant';
export type { WaldeCloudCase, WaldeCloudCaseRequester } from './sdk/domain/entities/grant/walde-cloud-case';
export type { WaldeGrantedCase, WaldeGrantedCases } from './sdk/domain/entities/grant/walde-cloud-types';
export type {
  CaseChangeOptions,
  CloudCaseFileParams,
  CloudCaseListParams,
  CloudStartExecutionOnNewCaseParams,
  WaldeCaseResolvable,
  WaldeCloudCaseOperations,
  WaldeCloudCasesOperations,
} from './sdk/domain/ports/in/cloud-case-operations';
export type { CasePoolUser, CloudCaseUser, SignedInCaseUser } from './sdk/domain/entities/case/signed-in-case-user';
export type { AttachedCaseFile, CaseReference, PostedCaseComment, StartedTaskExecution } from './sdk/domain/entities/case/task-case-operations';
export { WaldeCaseAccessError } from './sdk/domain/errors/walde-case-access-error';
export { WaldeCaseError, CASE_ERROR_REASONS, isWaldeCaseErrorReason } from './sdk/domain/errors/walde-case-error';
export type { WaldeCaseErrorReason } from './sdk/domain/errors/walde-case-error';
export { WaldeWorkflowError, WORKFLOW_ERROR_REASONS, isWaldeWorkflowErrorReason } from './sdk/domain/errors/walde-workflow-error';
export type { WaldeWorkflowErrorReason, WaldeWorkflowIssue } from './sdk/domain/errors/walde-workflow-error';
export type { CaseAssignee, CaseRequester, CaseResolution, CaseStatus, CaseUser, WaldeCase } from './sdk/domain/entities/case/walde-case';
export type { CaseAuthor, CaseChannel, WaldeCaseEvent } from './sdk/domain/entities/case/walde-case-event';
export type { OpenedCaseFile, WaldeCaseFile } from './sdk/domain/entities/case/walde-case-file';
export type { WaldeCaseEventPage, WaldeCasePage } from './sdk/domain/entities/case/walde-case-page';
export type { CaseParams } from './sdk/domain/entities/case/case-address';
export type { StartExecutionParams } from './sdk/domain/entities/case/started-execution';
export type {
  CaseCommentParams,
  CaseDetailChange,
  CaseEventsParams,
  CasePageParams,
  CasePauseParams,
  CaseResolutionParams,
  CaseRunParams,
  CaseStatusParams,
} from './sdk/domain/entities/case/case-operations';
// The grant typing surface a UI compilation may name when it mirrors a
// handler's `this.cloud()` client type (types only; `cloud()` itself refuses
// at run time in a browser bundle).
export { WaldeStore } from './sdk/domain/entities/store';
export type { WaldeStoreClass, StoreDocument } from './sdk/domain/entities/store';
// A UI compilation reads the schema versions of a store or a chart too: the
// registry of the feeds names each feed class, whose file imports what it grants.
export { WaldeStoreVersion } from './sdk/domain/entities/store-version';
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
export { WaldeUser } from './sdk/domain/entities/auth/walde-user';
export type { WaldeAllUsers, WaldeRecipient, WaldeRootUser, WaldeUserByEmail, WaldeUserFromInput, WaldeUserPoolParam } from './sdk/domain/entities/auth/walde-user';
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
export type { SiteUserAccount, SiteUserAccountChannel, SiteUserLinkCode } from './sdk/domain/entities/site-user-account';
export type { SiteUserAccountOperations } from './sdk/domain/ports/in/site-user-account-operations';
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
// File stores — the authoring surface (spec issues/2026-12-18-file-storage
// spec-01): a file store is a class extending `WaldeFiles` under
// dev/cloud/src/files, and a handler reaches it through
// `this.cloud().files(Store)`.
export { WaldeFiles } from './sdk/domain/entities/files';
export type { WaldeFilesClass, WaldeFilesAccess } from './sdk/domain/entities/files';
export type { WaldeFilesGrant, WaldeFilesCapability } from './sdk/domain/entities/files-grant';
export type {
  WaldeFile,
  WaldeFileSummary,
  WaldeFileBody,
  WaldeFilesPage,
  WaldeDownloadTarget,
  WaldeUploadTarget,
} from './sdk/domain/entities/file';
export type {
  WaldeFilesOperations,
  WaldeFilesListOperation,
  WaldeFilesResolvable,
  WaldeFilePutInput,
  WaldeFileReadOptions,
  WaldeUploadTargetOptions,
} from './sdk/domain/ports/in/files-operations';
// File stores, part 2 (spec issues/2026-12-18-file-storage spec-02): public
// stores, browser uploads, and the frontend's walde.files(...).
export { PUBLIC_SAFE_CONTENT_TYPES, PUBLIC_INLINE_CONTENT_TYPES } from './sdk/domain/entities/public-safe-content-types';
export { FrontendFilesFuture, PUBLIC_FILES_ROUTE } from './sdk/infra/futures/frontend-files-future';
export type { WaldeFilesRegistry, WaldeFilesName, WaldeRegisteredFiles } from './sdk/domain/entities/files-registry';
export type {
  WaldeFilesAddressOf,
  WaldePublicFilesAddress,
  WaldePrivateFilesAddress,
  WaldePrivateFilesUrlRefusal,
} from './sdk/infra/futures/frontend-files-future';
export { FrontendFilesUploadFuture, FrontendFilesUploader } from './sdk/infra/futures/frontend-files-upload-future';
export { POST_TARGET_FAILURES } from './sdk/infra/adapters/files/fetch-files-upload-transport';
export type { WaldeGrantedFiles } from './sdk/domain/entities/grant/walde-cloud-types';
export { WaldeFilesAccessError } from './sdk/domain/errors/walde-files-access-error';
export { WaldeFilesError, WALDE_FILES_ERROR_REASONS } from './sdk/domain/errors/walde-files-error';
export type { WaldeFilesErrorReason } from './sdk/domain/errors/walde-files-error';
// Feeds — the authoring surface (spec issues/2026-12-22-walde-reactivity
// spec-01): a feed is a class extending `WaldeFeed` under
// dev/cloud/src/feeds, and a handler publishes to it through
// `this.cloud().feed(Feed, params)`.
export { WaldeFeed, FEED_MAX_MESSAGE_BYTES } from './sdk/domain/entities/feed';
export type {
  WaldeFeedClass,
  WaldeFeedAnyParams,
  WaldeFeedSubscriber,
  WaldeFeedReceipt,
  WaldeFeedParamsOf,
  WaldeFeedMessageOf,
  WaldeFeedMessageInputOf,
} from './sdk/domain/entities/feed';
export type { WaldeFeedGrant, WaldeFeedCapability } from './sdk/domain/entities/feed-grant';
export type { WaldeGrantedFeed } from './sdk/domain/entities/grant/walde-cloud-types';
export type { WaldeFeedOperations, WaldeFeedPublishFuture } from './sdk/domain/ports/in/feed-operations';
// Feeds, part 2 (spec issues/2026-12-22-walde-reactivity spec-02): a page
// listens through `walde.feed('<name>', params).subscribe(listener)`.
export type { WaldeFeedsRegistry, WaldeFeedName, WaldeFeedParams, WaldeFeedMessage, WaldeNamedFeedParamsArgument } from './sdk/domain/entities/feeds-registry';
export type { WaldeFeedSubscription, WaldeFeedState, WaldeFeedSync, WaldeFeedMessageInfo } from './sdk/domain/entities/feed-subscription';
export type { FrontendFeed } from './sdk/infra/futures/frontend-feed';
export { canonicalFeedParams } from './sdk/domain/entities/feed-address';
export { WaldeFeedError, WALDE_FEED_ERROR_REASONS } from './sdk/domain/errors/walde-feed-error';
export type { WaldeFeedErrorReason } from './sdk/domain/errors/walde-feed-error';
export { WaldeFeedAccessError } from './sdk/domain/errors/walde-feed-access-error';
export { WaldeFeedMessageError } from './sdk/domain/errors/walde-feed-message-error';
export { WaldeFeedPublishError } from './sdk/domain/errors/walde-feed-publish-error';
export type { WaldeApiInput, WaldeApiRegistry } from './sdk/domain/entities/api';
export { WaldeInput } from './sdk/domain/entities/task-input';
export { WaldeRawRequest } from './sdk/domain/entities/raw-request';
export type { WaldeInputIssue, WaldeInputSchema, WaldeInputSchemaResult } from './sdk/domain/entities/task-input';
// Where a task runs: `readonly runtime = WaldeRuntime.dedicated({ memory: 1024, timeout: '5m' })`.
export { WaldeRuntime, RUNTIME_BRAND } from './sdk/domain/entities/task-runtime-declaration';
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
} from './sdk/domain/entities/task-runtime-declaration';
export { WaldeTrigger, SCHEDULE_BRAND, TRIGGER_BRAND, TRIGGER_PAYLOAD } from './sdk/domain/entities/task-trigger';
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
} from './sdk/domain/entities/task-trigger';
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
} from './sdk/domain/entities/schedule-spec';
export { validateScheduleSpec } from './sdk/domain/entities/schedule-spec';
export type { ScheduleSpecValidation } from './sdk/domain/entities/schedule-spec';
// An application event, defined once anywhere in the cloud package:
// `WaldeEvent.define({ name, payload })`. The definition carries the brand,
// the name and the structural schema of the payload; `readEventPayload`
// validates a publication against it, as `events().emit` does.
export { WaldeEvent, EVENT_BRAND, EVENT_NAME_PATTERN, PLATFORM_EVENT_NAMES, isSubscribableEventName, isWaldeEventName, isWaldeEventDefinition, readEventPayload, EVENT_DATA_MAX_BYTES } from './sdk/domain/entities/walde-event';
export type { WaldeEventDefinition, WaldeEventDefinitionInput, EventPayloadRead } from './sdk/domain/entities/walde-event';
export type {
  BaseTriggerSource,
  TaskTriggerSource,
  HttpApiTriggerSource,
  ScheduleTriggerSource,
  EventTriggerSource,
  WorkflowStepTriggerSource,
  TaskInvocationEvent,
  TaskInvocation,
} from './sdk/domain/entities/task-invocation';
export type { TaskExecutionOutcome } from './sdk/domain/entities/task-outcome';
export type {
  TaskKind,
  TaskExecution,
  ITaskLogger,
  ITaskCloud,
  ITaskEvents,
  TaskContext,
  TaskSite,
  ApiTaskContext,
} from './sdk/domain/entities/task-context';
export type { NewTaskCaseFile, TaskCase, TaskCaseFile } from './sdk/domain/entities/task-case';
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
export { WaldeToolError } from './sdk/domain/errors/walde-tool-error';
export { WaldeUserPoolAccessError } from './sdk/domain/errors/walde-user-pool-access-error';
export type { WaldeUserPoolAccessErrorDetails } from './sdk/domain/errors/walde-user-pool-access-error';
export { WaldeUserPoolUserError } from './sdk/domain/errors/walde-user-pool-user-error';
export type { WaldeUserPoolUserErrorReason } from './sdk/domain/errors/walde-user-pool-user-error';
export { WaldeSiteUserAccountError } from './sdk/domain/errors/walde-site-user-account-error';
export type { WaldeSiteUserAccountErrorReason } from './sdk/domain/errors/walde-site-user-account-error';
export { WaldeConfigurationError } from './sdk/domain/errors/walde-configuration-error';
export { WaldeUsageError } from './sdk/domain/errors/walde-usage-error';
export { WaldeNetworkError } from './sdk/domain/errors/walde-network-error';
export { WaldeCloudApiError } from './sdk/domain/errors/walde-cloud-api-error';
export type { WaldeCloudApiErrorDetails } from './sdk/domain/errors/walde-cloud-api-error';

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
  UsageWorkflowLine,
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
export type { ChatNewData, ChatStreamData, ChatStreamEndData, ChatThinkingData, ChatMessageCompleteData, ChatAttachmentStatusData, ChatCostEstimateData, BackgroundTaskAgent, BriefUpdatedData, BriefTodosData, ChatWorkflowRequestData, ChatWorkflowRequestState, ChatWorkflowRequestValue, CallStateData, CallLineData, CallEndedData, EstimateUpdatedData, UiNavData, ContextItem, OpeningDisplay } from '@walde.ai/ws-protocol';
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

// Billing — the result types and the error of admin.billing() (spec issues/2026-12-19-stripe-billing, spec-02); the chain rides the browser-admin entry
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
export { WaldeBillingError, WALDE_BILLING_ERROR_REASONS, isWaldeBillingErrorReason } from './sdk/domain/errors/walde-billing-error';
export type { WaldeBillingErrorReason } from './sdk/domain/errors/walde-billing-error';
export { mintBillingRequestId, BILLING_REQUEST_ID_PATTERN, BILLING_INVOICES_MAX_LIMIT } from './sdk/infra/futures/billing-params';
export type { AutoTopUp, AutoTopUpState, AutoTopUpSettings, AutoTopUpSettingsInput, AutoTopUpFailureReason } from './sdk/domain/entities/auto-top-up';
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

// Open items — what waits for a person, admin.openItems().list() (spec issues/2026-12-22-hub-ux, spec-05); never mediated
export type { OpenItem, DeploymentFailedOpenItem, GitHubAttentionOpenItem, GitHubAttentionState, WhatsAppAttentionOpenItem, WhatsAppAttentionReason, StripeAttentionOpenItem } from './sdk/domain/entities/open-item';

// The Inbox — admin.inbox() and the pages of admin.chats({ limit, cursor, query }); never mediated
export type { InboxNote, InboxNoteDetail, InboxNotesPage } from './sdk/domain/entities/inbox-note';
export type { ChatsPage } from './sdk/domain/entities/chats-page';
export type { ListPageInput } from './sdk/domain/entities/list-page';

// The devices with notifications — admin.pushDevices(); never mediated
export type { PushDevice, PushDeviceInput, PushEvents, PushSubscriptionInput } from './sdk/domain/entities/push-device';

// GitHub — the result types and the error of admin.github() and project({ id }).github() (spec issues/2026-12-18-github-integration, spec-02); the chain rides the browser-admin entry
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

// The tenant's own Stripe accounts — admin.stripe(), project({ id }).stripe() and stage({ name }).stripe() (spec issues/2026-12-23-stripe-connector, spec-01); never mediated. Types and the error only: the client lives in ./browser-admin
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
