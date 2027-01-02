// Node.js exports (includes admin functionality)
export { MakeWalde } from './sdk/make-walde';
export { MakeWaldeAdmin } from './sdk/make-walde-admin';
export { MakeWaldeCloud } from './sdk/make-walde-cloud';
export type { WaldeCloudConfig } from './sdk/make-walde-cloud';
export type { WaldeCloudRelay } from './sdk/infra/futures/walde-cloud-future';
export { MakeWaldeWorkspace } from './sdk/make-walde-workspace';
export { BuiltUiCheckFuture } from './sdk/infra/futures/built-ui-check-future';
export { CloudWorkspaceFuture, LegacyAccessFuture } from './sdk/infra/futures/cloud-workspace-future';
export type { CloudWorkspaceParams } from './sdk/infra/futures/cloud-workspace-future';
export {
  UserPoolWorkspaceFuture,
  ScaffoldUserPoolFuture,
} from './sdk/infra/futures/user-pool-workspace-future';
export type { UserPoolWorkspaceParams } from './sdk/infra/futures/user-pool-workspace-future';
export { ChartWorkspaceFuture, ScaffoldChartFuture } from './sdk/infra/futures/chart-workspace-future';
export type { ChartWorkspaceParams } from './sdk/infra/futures/chart-workspace-future';
export { LedgerWorkspaceFuture, ScaffoldLedgerFuture } from './sdk/infra/futures/ledger-workspace-future';
export type { LedgerWorkspaceParams } from './sdk/infra/futures/ledger-workspace-future';
export {
  UserPoolsWorkspaceFuture,
  SyncUserPoolRegistriesFuture,
  ListLocalUserPoolsFuture,
} from './sdk/infra/futures/user-pools-workspace-future';
export type { UserPoolsWorkspaceParams } from './sdk/infra/futures/user-pools-workspace-future';
export {
  FilesWorkspaceFuture,
  ScaffoldFilesFuture,
  FileStoresWorkspaceFuture,
  SyncFilesRegistriesFuture,
} from './sdk/infra/futures/files-workspace-future';
export type { FilesWorkspaceParams, FileStoresWorkspaceParams } from './sdk/infra/futures/files-workspace-future';
export type { ScaffoldedFiles } from './sdk/domain/interactors/workspace/scaffold-files';
export { renderFilesRegistries } from './sdk/domain/interactors/workspace/render-files-registries';
export { CaseCategoriesWorkspaceFuture, SyncCaseCategoriesRegistryFuture } from './sdk/infra/futures/case-categories-workspace-future';
export type { CaseCategoriesWorkspaceParams } from './sdk/infra/futures/case-categories-workspace-future';
export { FeedsWorkspaceFuture, SyncFeedsRegistriesFuture } from './sdk/infra/futures/feeds-workspace-future';
export type { FeedsWorkspaceParams } from './sdk/infra/futures/feeds-workspace-future';
export { renderFeedsRegistries } from './sdk/domain/interactors/workspace/render-feeds-registries';
export { FeedWorkspaceFuture, ScaffoldFeedFuture } from './sdk/infra/futures/feed-workspace-future';
export type { FeedWorkspaceParams } from './sdk/infra/futures/feed-workspace-future';
export type { ScaffoldFeedAudience, ScaffoldedFeed } from './sdk/domain/interactors/workspace/scaffold-feed';
export {
  LocalUserPoolFuture,
  LocalUserPoolUsersFuture,
  LocalUserPoolUserFuture,
  LocalUserPoolUserDraftFuture,
  LocalUserPoolUserGroupFuture,
  LocalUserPoolCreateFuture,
  LocalUserPoolUpdateFuture,
  LocalUserPoolGroupAddFuture,
  LocalUserPoolGroupRemoveFuture,
  LocalUserPoolDisableFuture,
  LocalUserPoolEnableFuture,
  LocalUserPoolResetPasswordFuture,
  LocalUserPoolDeleteFuture,
} from './sdk/infra/futures/local-user-pool-future';
export type { LocalUserPoolWorkspaceParams } from './sdk/infra/futures/local-user-pool-future';
export type { IUserPoolAdminLog } from './sdk/infra/dev/local-file-user-pool-admin-engine';
export type { BuiltUiCheck } from './sdk/domain/interactors/ui/check-built-ui';
export type { LegacyStoreAccessFinding } from './sdk/domain/interactors/workspace/find-legacy-store-access';
export { WaldeDevServer } from './sdk/infra/dev/walde-dev-server';
export { LocalFileDeadLetterForwarder } from './sdk/infra/dev/local-file-dead-letter-forwarder';
export { LocalTriggersFuture, LocalTriggerRunFuture } from './sdk/infra/futures/local-triggers-future';
export type { LocalTriggersParams } from './sdk/infra/futures/local-triggers-future';
export { LocalTriggerHttpClient, LOCAL_DEV_SERVER_PORT, LOCAL_TRIGGERS_ROUTE_PREFIX } from './sdk/infra/adapters/local-trigger-http-client';
export type { LocalRouteRequest, LocalRouteResponse, LocalRouteRefusalMapping } from './sdk/infra/adapters/local-trigger-http-client';
export type { LocalTriggerRunRequest, ILocalTriggerRunner } from './sdk/domain/ports/out/local-trigger-runner';
export type { TriggerRunDocument, TriggerOutcomeDocument, LocalEventDelivery, LocalEventDispatchDocument, LocalEventStartedRun } from './sdk/domain/entities/trigger-run';
export { triggerRunExitCodeOf, triggerOutcomeDocumentOf } from './sdk/domain/entities/trigger-run';
// The local event bus of `walde dev` (spec issues/2026-12-15-scheduled-event-triggers, part 3).
export { LocalEventsFuture, LocalEventEmitFuture } from './sdk/infra/futures/local-events-future';
export type { LocalEventsParams, LocalEventEmitRequest } from './sdk/infra/futures/local-events-future';
export { LocalWhatsAppFuture, LocalWhatsAppReceiveFuture } from './sdk/infra/futures/local-whatsapp-future';
export type { LocalWhatsAppParams } from './sdk/infra/futures/local-whatsapp-future';
export type { LocalWhatsAppFile, LocalWhatsAppMessage } from './sdk/domain/ports/out/local-whatsapp-client';
export { LocalEventsHttpClient, LOCAL_EVENTS_ROUTE_PREFIX } from './sdk/infra/adapters/local-events-http-client';
export type { LocalEventPublishRequest, ILocalEventPublisher } from './sdk/domain/ports/out/local-event-publisher';
// The feeds of `walde dev` from a terminal (spec issues/2026-12-22-walde-reactivity, part 3).
export { LocalFeedsFuture, LocalFeedPublishFuture, LocalFeedListenFuture } from './sdk/infra/futures/local-feeds-future';
export type { LocalFeedsParams, LocalFeedPublishParams, LocalFeedListenParams } from './sdk/infra/futures/local-feeds-future';
export { LocalFeedHttpClient, LOCAL_FEEDS_ROUTE_PREFIX } from './sdk/infra/adapters/local-feed-http-client';
export type { ILocalFeedClient, LocalFeedMessageDocument, LocalFeedPublishDocument } from './sdk/domain/ports/out/local-feed-client';
export { LocalEventDispatcher } from './sdk/infra/dev/local-event-dispatcher';
export type { LocalEventSubscriber, LocalEventSubscriberTrigger, LocalEventDispatcherParams } from './sdk/infra/dev/local-event-dispatcher';
export type { ILocalEventDispatcher, LocalEventDispatchInput } from './sdk/domain/ports/out/local-event-dispatcher';
// Tools: the scaffold behind `walde tool create` and the local run behind `walde tool run`.
export { ToolWorkspaceFuture, ScaffoldToolFuture } from './sdk/infra/futures/tool-workspace-future';
export type { ToolWorkspaceParams } from './sdk/infra/futures/tool-workspace-future';
export type { ScaffoldedTool } from './sdk/domain/interactors/workspace/scaffold-tool';
export { readSkillsModule } from './sdk/infra/adapters/read-skills-module';
// What the push's generated entry calls for every connector file, with `FileSkillDocumentReader` for its `SKILL.md`.
export { connectorTaskDescriptorsOf, readConnectorModule } from './sdk/domain/interactors/cloud/read-connector-module';
export { FileSkillDocumentReader } from './sdk/infra/adapters/file-skill-document-reader';
export { SkillWorkspaceFuture, ScaffoldSkillFuture } from './sdk/infra/futures/skill-workspace-future';
export type { SkillWorkspaceParams } from './sdk/infra/futures/skill-workspace-future';
export type { ScaffoldedSkill } from './sdk/domain/interactors/workspace/scaffold-skill';
// WhatsApp templates: the scaffold behind `walde whatsapp template create`.
export { WhatsAppTemplateWorkspaceFuture, ScaffoldWhatsAppTemplateFuture } from './sdk/infra/futures/whatsapp-template-workspace-future';
export type { WhatsAppTemplateWorkspaceParams } from './sdk/infra/futures/whatsapp-template-workspace-future';
export type { ScaffoldedWhatsAppTemplate } from './sdk/domain/interactors/workspace/scaffold-whatsapp-template';
// Agents: the scaffolds behind `walde agent create` and `walde agent profile create`, and the check behind `walde agent check`.
export { AgentWorkspaceFuture, AgentProfileWorkspaceFuture, ScaffoldAgentFuture, ScaffoldAgentProfileFuture } from './sdk/infra/futures/agent-workspace-future';
export type { AgentWorkspaceParams, AgentProfileWorkspaceParams } from './sdk/infra/futures/agent-workspace-future';
export type { ScaffoldedAgent } from './sdk/domain/interactors/workspace/scaffold-agent';
export type { ScaffoldedAgentProfile } from './sdk/domain/interactors/workspace/scaffold-agent-profile';
export { AgentsWorkspaceFuture, CheckAgentsFuture } from './sdk/infra/futures/agents-workspace-future';
export type { AgentsWorkspaceParams, CheckAgentsOptions } from './sdk/infra/futures/agents-workspace-future';
export type { CheckedAgents } from './sdk/domain/interactors/workspace/check-agents';
export { LocalWorkflowsFuture } from './sdk/infra/futures/local-workflows-future';
export type { LocalAnswerFile, LocalAnswerGiven, LocalAnswerParams, LocalSkipParams, LocalTriggerStartParams, LocalWaitSkipped, LocalWorkflowsParams } from './sdk/infra/futures/local-workflows-future';
export { LocalWorkflowsHttpClient } from './sdk/infra/adapters/local-workflows-http-client';
export type { LocalDevProject } from './sdk/infra/adapters/local-workflows-http-client';
export { LocalToolsFuture, LocalToolRunFuture } from './sdk/infra/futures/local-tools-future';
export type { LocalToolsParams } from './sdk/infra/futures/local-tools-future';
export { LocalToolsHttpClient, LOCAL_TOOLS_ROUTE_PREFIX } from './sdk/infra/adapters/local-tools-http-client';
export type { LocalToolRunRequest, ILocalToolRunner } from './sdk/domain/ports/out/local-tool-runner';
export { LocalTasksFuture, LocalTaskTriggersFuture } from './sdk/infra/futures/local-tasks-future';
export type { LocalTasksParams } from './sdk/infra/futures/local-tasks-future';
export type { LocalTaskTriggers, LocalTaskTrigger } from './sdk/domain/interactors/workspace/read-local-triggers';
export { defaultEventTriggerIdOf, eventConstantNameOf, eventDefinitionFileStemOf } from './sdk/domain/interactors/workspace/scaffold-task';
export type { ScaffoldTaskTrigger, ScaffoldTaskScheduleTrigger, ScaffoldTaskEventTrigger, ScaffoldTaskResult } from './sdk/domain/interactors/workspace/scaffold-task';
export { EventEmitFuture, WaldeCloudEvents } from './sdk/infra/futures/cloud-event-future';
export type { WaldeCloudResolved } from './sdk/infra/futures/walde-cloud-future';
export type { WaldeDevServerParams } from './sdk/infra/dev/walde-dev-server';
export {
  LOCAL_USER_POOL_API_VERSION,
  LocalUserPoolStore,
} from './sdk/infra/dev/local-user-pool-store';
export { SrpVerifierFactory } from './sdk/domain/entities/auth/srp-verifier-factory';
export type {
  SrpVerifier,
  CreateSrpVerifierInput,
  CreateSrpVerifierWithSaltInput,
} from './sdk/domain/entities/auth/srp-verifier-factory';
export { WebCryptoSrpCrypto } from './sdk/infra/adapters/auth/web-crypto-srp-crypto';
export type { ISrpCrypto } from './sdk/domain/ports/out/srp-crypto';
export { LocalUserPoolIdentity } from './sdk/infra/dev/auth/local-user-pool-identity';
export type { LocalUserPoolIdentityParams } from './sdk/infra/dev/auth/local-user-pool-identity';
export {
  LOCAL_SIGNING_KEYS_API_VERSION,
  LocalSigningKeys,
} from './sdk/infra/dev/auth/local-signing-keys';
export type {
  LocalSigningKeysParams,
  LocalPublicJwk,
  LocalJwksDocument,
  LocalSigningKeyMaterial,
} from './sdk/infra/dev/auth/local-signing-keys';
export type {
  LocalUserPoolMetadata,
  LocalUserPoolGroupEntry,
  LocalUserPoolAttributeEntry,
  LocalUserPoolUserRecord,
  LocalUserPoolUserStatus,
  LocalUserPoolPendingCode,
  LocalUserPoolTotp,
  LocalUserPoolSession,
  CreateLocalUserInput,
} from './sdk/infra/dev/local-user-pool-store';
export type { WaldeConfig } from './sdk/make-walde';
export type { WaldeAuthStorage } from './sdk/domain/ports/out/auth-storage';
export type { WaldeAdminConfig } from './sdk/make-walde-admin';

// Backend notification publisher (node-only: AWS SDK)
export { SnsEventPublisher } from './sdk/infra/adapters/sns-event-publisher';

// The store data plane (spec issues/2026-12-05-walde-store, part 2),
// node-only: the four terminal futures `this.cloud().store(...)` exposes and
// the error an engine failure resolves to. The authoring surface of a store
// (`WaldeStore`, `WaldeStoreVersion`, the grants) rides the shared barrel
// instead.
export { WaldeStoreEngineError } from './sdk/domain/errors/walde-store-engine-error';
export { WaldeUserPoolEngineError } from './sdk/domain/errors/walde-user-pool-engine-error';
export { StoreFuture } from './sdk/infra/futures/store-future';
export { StorePutFuture } from './sdk/infra/futures/store-put-future';
export { StoreGetFuture } from './sdk/infra/futures/store-get-future';
export { StoreDeleteFuture } from './sdk/infra/futures/store-delete-future';
export { StoreScanFuture } from './sdk/infra/futures/store-scan-future';
export { StoreCreateFuture } from './sdk/infra/futures/store-create-future';
export { StoreUpdateFuture } from './sdk/infra/futures/store-update-future';
export { StoreQueryFuture } from './sdk/infra/futures/store-query-future';
export { StoreIndexFuture } from './sdk/infra/futures/store-index-future';
export { StoreTransactionFuture } from './sdk/infra/futures/store-transaction-future';
export { ChartFuture, ChartBookFuture, AccountFuture, AccountListFuture, AccountPropertiesFuture, ChartOperationFuture } from './sdk/infra/futures/chart-future';
export { UserPoolFuture } from './sdk/infra/futures/user-pool-future';
export { UserPoolUserFuture } from './sdk/infra/futures/user-pool-user-future';
export { UserPoolUserDraftFuture } from './sdk/infra/futures/user-pool-user-draft-future';
export { UserPoolUserGroupFuture } from './sdk/infra/futures/user-pool-user-group-future';
export { UserPoolGroupFuture } from './sdk/infra/futures/user-pool-group-future';
export { UserPoolUsersFuture } from './sdk/infra/futures/user-pool-users-future';
export { UserPoolGetFuture } from './sdk/infra/futures/user-pool-get-future';
export { UserPoolListFuture } from './sdk/infra/futures/user-pool-list-future';
export { UserPoolCreateFuture } from './sdk/infra/futures/user-pool-create-future';
export { UserPoolUpdateFuture } from './sdk/infra/futures/user-pool-update-future';
export { UserPoolGroupAddFuture } from './sdk/infra/futures/user-pool-group-add-future';
export { UserPoolGroupRemoveFuture } from './sdk/infra/futures/user-pool-group-remove-future';
export { UserPoolDisableFuture } from './sdk/infra/futures/user-pool-disable-future';
export { UserPoolEnableFuture } from './sdk/infra/futures/user-pool-enable-future';
export { UserPoolSignOutFuture } from './sdk/infra/futures/user-pool-sign-out-future';
export { UserPoolResetPasswordFuture } from './sdk/infra/futures/user-pool-reset-password-future';
export { UserPoolDeleteFuture } from './sdk/infra/futures/user-pool-delete-future';
export type { StoreKeyOf, StorePutKeyOf, StoreDocumentOf } from './sdk/infra/futures/store-future';
export type { StorePage } from './sdk/domain/ports/in/store-operations';

// Local-dev notification relay stand-in (node-only: console) and the local
// relay's sentinel values, exposed so tests and tooling can reference the
// local relay contract without magic strings.
export { ConsoleEventPublisher } from './sdk/infra/adapters/console-event-publisher';
export {
  LOCAL_NOTIFICATION_TOPIC_ARN,
  LOCAL_TENANT_ID,
} from './sdk/infra/dev/local-notification-relay';

// WebSocket node adapter
export { NodeWebSocketClientFactory } from './sdk/infra/adapters/node-web-socket-client-factory';
export type { IWebSocketClientFactory } from './sdk/domain/ports/in/web-socket-client-factory';
export type { IWebSocketClient } from './sdk/domain/ports/in/web-socket-client';

// Re-export everything from SDK for Node.js
export * from './sdk';

// Asset previews — the derived renditions of a PDF asset and the public
// asset manifest that describes them (spec
// issues/2026-12-03-pdf-preview-auto-generation). The barrel carries them;
// they are named here too so the node surface states its own. Types only.
export type { AssetPreview, AssetPreviews, AssetPreviewBox, AssetKeySource } from './sdk/domain/entities/asset-preview';
export type { AssetManifest, AssetManifestEntry, AssetPreviewState, AssetPreviewReason, AssetPreviewRendition } from './sdk/domain/entities/asset-manifest';
export type { AssetManifestFuture } from './sdk/infra/futures/asset-manifest-future';
export type { AssetPreviewFuture, AssetPreviewsFuture } from './sdk/infra/futures/asset-preview-future';
export type { FrontendAssetFuture } from './sdk/infra/futures/frontend-asset-future';

// Mediation vocabulary (browser entry owns it; re-exported here so
// node-resolved consumers — tests, tooling — reach the same types)
export type { CommandDescriptor, CommandOperation } from './sdk/domain/entities/command-descriptor';
export type { SerializedResult } from './sdk/domain/entities/serialized-result';
export { serializeResult, deserializeResult } from './sdk/domain/entities/serialized-result';
export type { FutureMediator } from './sdk/domain/ports/out/future-mediator';
export type { MediableFuture } from './sdk/domain/ports/in/mediable-future';
export type { ChatSessionSummary } from './sdk/domain/entities/chat-session-summary';
export type { ChatSessionDetail, ChatWorkflowRequest } from './sdk/domain/entities/chat-session-detail';
export type { WorkflowRequestAnswer, WorkflowRequestAnswerOutcome } from './sdk/domain/entities/workflow-request-answer';

// The task runtime (node-only: asynchronous local storage, the standard
// output, and `MakeWaldeCloud` as the outbound surface). `createTaskHandler`
// wraps a Task instance in its Lambda handler; `WaldeTaskHandler` is what it
// returns. `TaskRuntime` is the engine itself and the adapters are the
// transports it routes to; `createTaskContext`, `RecordingTaskLogger` and
// `invokeTask` run a Task through the real runtime in a test.
export { WaldeTaskHandler, createTaskHandler } from './sdk/infra/lambda/walde-task-handler';
export type { TaskHandlerDependencies, TaskHandlerOptions } from './sdk/infra/lambda/walde-task-handler';
// The handler of a Lambda several tasks share, which the push's bundles import.
export { SharedTaskHandler, createSharedTaskHandler } from './sdk/infra/lambda/shared-task-handler';
export type { SharedTaskEntry, SharedTaskHandlerOptions } from './sdk/infra/lambda/shared-task-handler';
export { HttpRouteSelector } from './sdk/infra/runtime/http-route-selector';
export type { ISharedInvocationSelector, SharedInvocation } from './sdk/domain/ports/in/shared-invocation-selector';
// The task of a connector's tool, which its bundle wraps, and the internal
// contract between the platform and its Lambda.
export { ConnectorToolTask } from './sdk/infra/runtime/connector-tool-task';
export type { ConnectorToolTaskParams } from './sdk/infra/runtime/connector-tool-task';
export { ConnectorCallInvocationAdapter } from './sdk/infra/runtime/connector-call-invocation-adapter';
export { ConnectorCallSelector } from './sdk/infra/runtime/connector-call-selector';
export {
  CONNECTOR_CALL_API_VERSION,
  CONNECTOR_CALL_SOURCE,
  MAX_CONNECTOR_CALL_MESSAGE_LENGTH,
  MAX_CONNECTOR_CALL_OUTPUT_BYTES,
} from './sdk/infra/runtime/connector-call-contract';
export type {
  ConnectorCallAnswer,
  ConnectorCallInvocation,
  ConnectorCallIssue,
  ConnectorCallMisconfiguredReason,
  ConnectorCallOutcome,
} from './sdk/infra/runtime/connector-call-contract';
// The entry of the bundle that admits the listeners of a site's feeds; the
// push generates the call.
export { FeedGateHandler, createFeedGateHandler } from './sdk/infra/runtime/feed-gate-handler';
export type { FeedGateAnswer, FeedGateSources } from './sdk/infra/runtime/feed-gate-handler';

// The entry of the bundle of a workflow's upgrade function, which the push generates.
export { WorkflowUpgradeHandler, createWorkflowUpgradeHandler } from './sdk/infra/runtime/workflow-upgrade-handler';
export type { WorkflowUpgradeSources } from './sdk/infra/runtime/workflow-upgrade-handler';
export { TaskRuntime } from './sdk/infra/runtime/task-runtime';
export type {
  RuntimeTaskInstance,
  TaskRuntimeDependencies,
  TaskRuntimeOptions,
  TaskLoggerFactory,
  TaskCloudFactory,
} from './sdk/infra/runtime/task-runtime';
// The case a task posts to, one for each invocation.
export type { TaskCaseFactory, TaskCaseRequest, TaskCaseRun } from './sdk/infra/runtime/case/task-case-run';
export type { StepCaseFilesAccess } from './sdk/domain/ports/out/step-case-files';
export { HttpApiInvocationAdapter } from './sdk/infra/runtime/http-api-invocation-adapter';
export type { HttpApiCompletionMeta, LambdaProxyResult } from './sdk/infra/runtime/http-api-invocation-adapter';
export { JsonTaskLogger } from './sdk/infra/runtime/json-task-logger';
export type { TaskLoggerBinding, TaskLoggerSeverity, TaskLogWriter } from './sdk/infra/runtime/json-task-logger';
export { NodeTaskContextProvider, nodeTaskContextProvider } from './sdk/infra/runtime/node-task-context-provider';
export { DefaultInvocationAdapterRegistryFactory } from './sdk/infra/runtime/default-invocation-adapter-registry';
export type { DefaultTriggerSource } from './sdk/infra/runtime/default-invocation-adapter-registry';
export { ScheduleInvocationAdapter } from './sdk/infra/runtime/schedule-invocation-adapter';
export { EventInvocationAdapter } from './sdk/infra/runtime/event-invocation-adapter';
export { TriggeredRunInvocationAdapter } from './sdk/infra/runtime/triggered-run-invocation-adapter';
export type { TriggerInvocationV1, TriggerResultV1 } from './sdk/contracts/triggered-run/v1/trigger-invocation-v1';
// A task as a step of a workflow: the adapter, the selector of a shared
// Lambda, the two messages, and what a host passes beside the event.
export { WorkflowStepInvocationAdapter } from './sdk/infra/runtime/workflow-step-invocation-adapter';
export { WorkflowStepSelector } from './sdk/infra/runtime/workflow-step-selector';
export { HttpStepPayloadTransport } from './sdk/infra/adapters/http-step-payload-transport';
export { STEP_CONTRACT_VERSION } from './sdk/contracts/workflow-step/v1/step-contract-version';
export { MAX_INLINE_STEP_PAYLOAD_BYTES, MAX_STEP_OUTPUT_BYTES } from './sdk/domain/entities/step-limits';
export type { StepInvocationV1, StepOutputUploadV1 } from './sdk/contracts/workflow-step/v1/step-invocation-v1';
export type { StepResultV1 } from './sdk/contracts/workflow-step/v1/step-result-v1';
export type { IStepPayloadTransport, StepOutputUpload, StoredStepInput } from './sdk/domain/ports/out/step-payload-transport';
export type { TaskHostContext } from './sdk/domain/ports/in/task-host-context';
export type { QueuedCompletionMeta, QueuedTriggerKind } from './sdk/infra/runtime/queued-invocation';
export { SqsDeadLetterForwarder } from './sdk/infra/adapters/sqs-dead-letter-forwarder';
export type { SqsClientFactory } from './sdk/infra/adapters/sqs-dead-letter-forwarder';
export type { IDeadLetterForwarder, DeadLetterForward, DeadLetterRejection } from './sdk/domain/ports/out/dead-letter-forwarder';
export { DEAD_LETTER_ATTRIBUTES, DEAD_LETTER_MESSAGE_MAX_CHARACTERS } from './sdk/domain/ports/out/dead-letter-forwarder';
export {
  createTaskContext,
  invokeTask,
  invokeConnectorTool,
  handleTask,
  simulateSchedule,
  simulateRawRequest,
  simulateEvent,
  simulateWorkflowStep,
  RecordingTaskLogger,
  RecordingDeadLetterForwarder,
  createQueuedInvocationAdapters,
} from './sdk/infra/runtime/task-testing';
export { RecordingTaskCase } from './sdk/infra/runtime/case/recording-task-case';
export type { RecordingTaskCaseParams } from './sdk/infra/runtime/case/recording-task-case';
export type { CollectedCasePosts, DroppedStepPost, StepPost } from './sdk/domain/entities/case/step-post';
export type {
  CreateTaskContextParams,
  RecordingTaskContext,
  SimulatedRun,
  RecordedTaskLogEntry,
  InvokeTaskParams,
  InvokeConnectorToolParams,
  ConnectorToolInvocationOutcome,
  ConnectorToolOutput,
  AnyInvocationAdapters,
  QueuedInvocationAdapters,
  SimulateScheduleParams,
  SimulateRawRequestParams,
  SimulateEventParams,
  SimulateWorkflowStepParams,
} from './sdk/infra/runtime/task-testing';
// The runtime of a tool: the one place that runs one, whoever calls it, and
// the helpers that run one in a test.
export { ToolRuntime } from './sdk/infra/runtime/tool-runtime';
export type { ToolRuntimeParams } from './sdk/infra/runtime/tool-runtime';
export { NodeToolContextProvider, nodeToolContextProvider } from './sdk/infra/runtime/node-tool-context-provider';
// The object an agent's bundle exports, and the contract a host reads it by.
export { createAgentBundle } from './sdk/infra/runtime/create-agent-bundle';
export type { AgentBundleSkillSource, AgentBundleStepSource, AgentBundleToolSource, CreateAgentBundleParams } from './sdk/infra/runtime/create-agent-bundle';
export { MAX_AGENT_STEP_INPUT_LENGTH } from './sdk/domain/entities/agent-limits';
export { AGENT_BUNDLE_API_VERSION } from './sdk/contracts/agent-bundle/v1/agent-bundle-v1';
export type {
  AgentBundleCallV1,
  AgentBundleFileAnswerV1,
  AgentBundleFilesV1,
  AgentBundleParseV1,
  AgentBundleSkillV1,
  AgentBundleStepV1,
  AgentBundleToolAnswerV1,
  AgentBundleToolV1,
  AgentBundleV1,
} from './sdk/contracts/agent-bundle/v1/agent-bundle-v1';
export { AGENT_BUNDLE_V2_API_VERSION } from './sdk/contracts/agent-bundle/v2/agent-bundle-v2';
export type { AgentBundle, AgentBundleToolV2, AgentBundleV2 } from './sdk/contracts/agent-bundle/v2/agent-bundle-v2';
export { createToolRun, invokeTool } from './sdk/infra/runtime/tool-testing';
export type { CreateToolRunParams, InvokeToolParams } from './sdk/infra/runtime/tool-testing';
export { RecordingToolFiles } from './sdk/infra/runtime/recording-tool-files';
export { ApiCallerGate } from './sdk/infra/runtime/api-caller-gate';
export { OPEN_TASK_CALLER_GATE } from './sdk/domain/ports/out/task-caller-gate';
export type {
  DeployManifest,
  DeployManifestTask,
  DeployManifestStore,
  DeployManifestUserPool,
  DeployManifestPermission,
} from './sdk/domain/ports/out/deploy-bucket-uploader';

// The wrapper bundles were compiled around before tasks existed: a Cloud
// API instance served over HTTP. It delegates to the task runtime.
export { WaldeApiHandler } from './sdk/infra/lambda/walde-api-handler';
export type { WaldeApiHandlerOptions } from './sdk/infra/lambda/walde-api-handler';

// Re-export STD utilities
export * from './std';
export type { UserConversationSummary, ConversationsListInput } from './sdk/domain/entities/user-conversation-summary';
export type {
  ConversationResourceSummary,
  ConversationResourceAddInput,
  ConversationResourceAddResult,
  ConversationResourceResolveHint,
} from './sdk/domain/entities/conversation-resource';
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

// Store browser (admin SDK, spec issues/2026-12-12-store-browser)
export type { SiteStoreSummary, SiteStoreIndexSummary, SiteStoreIndexStatus, SiteStorePage, SiteStoreDocument } from './sdk/domain/entities/site-store';

// Environment variables and secrets (spec issues/2026-12-11-env-vars-secrets)
export {
  WaldeEnv,
  readApiEnvironmentDeclarations,
} from './sdk/domain/entities/environment';
export type {
  EnvironmentEntryKind,
  CloudApiEnvironmentDeclaration,
  VariableDeclaration,
  SecretDeclaration,
  EnvironmentDeclaration,
  WaldeEnvironment,
} from './sdk/domain/entities/environment';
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
export { DotEnvFileParser } from './sdk/infra/dev/dot-env-file-parser';

// Presets: the workspace future behind `walde preset add`.
export {
  PresetWorkspaceFuture,
  ScaffoldPresetFuture,
  PresetUserPoolsFuture,
} from './sdk/infra/futures/preset-workspace-future';
export type { PresetUserPoolInfo } from './sdk/domain/interactors/workspace/read-preset-user-pools';
export type { PresetWorkspaceParams } from './sdk/infra/futures/preset-workspace-future';
export {
  PRESETS_RELATIVE_PATH,
  PRESET_KINDS_AVAILABLE,
  unknownPresetKindMessage,
} from './sdk/domain/interactors/workspace/scaffold-preset';
export type { ScaffoldedPreset, PresetGooglePool } from './sdk/domain/interactors/workspace/scaffold-preset';
