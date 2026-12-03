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
export type { ChatSessionDetail } from './sdk/domain/entities/chat-session-detail';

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
export { UsageFuture, UsageSummaryFuture, UsageBreakdownFuture } from './sdk/infra/futures/usage-future';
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
