// Browser consumer exports (no admin / no Cognito dependencies)
export { MakeWalde } from './sdk/make-walde';
export type { WaldeConfig } from './sdk/make-walde';
export type { WaldeFuture } from './sdk/infra/futures/walde-future';

// Cloud API types — exported from browser.ts because WaldeApi and WaldeApiRegistry
// have no Node.js dependencies; users extend WaldeApi in cloud code but the class
// itself is safe for any compilation context.
export { WaldeApi } from './sdk/domain/entities/api';
export type { WaldeApiRegistry, WaldeInputSchema, WaldeInputIssue } from './sdk/domain/entities/api';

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

// Usage — the tenant's wallet and statement reads (spec
// issues/2026-11-14-plan-included-usage). The result types the hub names;
// the futures themselves ride the browser-admin entry's admin root.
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

// Knowledge Base read-path types
export type {
  KnowledgeBaseMatch,
  KnowledgeBaseObjectReference,
  KnowledgeBaseFetchResult,
} from './sdk/domain/entities/knowledge-base';

// WebSocket session types for hub chat
export type { ChatNewData, ChatStreamData, ChatStreamEndData, ChatThinkingData, ChatMessageCompleteData, ChatAttachmentStatusData, ChatCostEstimateData, BackgroundTaskAgent, BriefUpdatedData, BriefTodosData, EstimateUpdatedData, UiNavData, ContextItem, OpeningDisplay } from '@walde.ai/ws-protocol';
export type { IWaldeWSSession } from './sdk/domain/ports/in/walde-ws-session';
