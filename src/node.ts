// Node.js exports (includes admin functionality)
export { MakeWalde } from './sdk/make-walde';
export { MakeWaldeAdmin } from './sdk/make-walde-admin';
export { MakeWaldeCloud } from './sdk/make-walde-cloud';
export type { WaldeCloudConfig } from './sdk/make-walde-cloud';
export { MakeWaldeWorkspace } from './sdk/make-walde-workspace';
export { WaldeDevServer } from './sdk/infra/dev/walde-dev-server';
export type { WaldeConfig } from './sdk/make-walde';
export type { WaldeAdminConfig } from './sdk/make-walde-admin';

// Backend notification publisher (node-only: AWS SDK)
export { SnsEventPublisher } from './sdk/infra/adapters/sns-event-publisher';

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

// Mediation vocabulary (browser entry owns it; re-exported here so
// node-resolved consumers — tests, tooling — reach the same types)
export type { CommandDescriptor, CommandOperation } from './sdk/domain/entities/command-descriptor';
export type { SerializedResult } from './sdk/domain/entities/serialized-result';
export { serializeResult, deserializeResult } from './sdk/domain/entities/serialized-result';
export type { FutureMediator } from './sdk/domain/ports/out/future-mediator';
export type { MediableFuture } from './sdk/domain/ports/in/mediable-future';
export type { ChatSessionSummary } from './sdk/domain/entities/chat-session-summary';
export type { ChatSessionDetail } from './sdk/domain/entities/chat-session-detail';

// Node-only Cloud API Handlers
export { WaldeApiHandler } from './sdk/infra/lambda/walde-api-handler';
export type { LambdaProxyResult } from './sdk/infra/lambda/walde-api-handler';

// Re-export STD utilities
export * from './std';
export type { UserConversationSummary, ConversationsListInput } from './sdk/domain/entities/user-conversation-summary';
export type {
  ConversationResourceSummary,
  ConversationResourceAddInput,
  ConversationResourceAddResult,
} from './sdk/domain/entities/conversation-resource';
export type {
  UsageAllowances,
  UsageSummary,
  UsagePlatformCategory,
  UsageQuantities,
  UsageAgentLine,
  UsageProjectItem,
  UsageProjectLine,
  UsageBreakdown,
  UsageBreakdownInput,
} from './sdk/domain/entities/usage';
