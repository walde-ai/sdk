// Browser admin entry point
export { BrowserWebSocketClientFactory } from './sdk/infra/adapters/browser-web-socket-client-factory';
export type { IWebSocketClientFactory } from './sdk/domain/ports/in/web-socket-client-factory';
export type { IWebSocketClient } from './sdk/domain/ports/in/web-socket-client';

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
