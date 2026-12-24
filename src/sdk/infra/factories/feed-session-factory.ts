import { IdTokenUserMapper } from '@/sdk/domain/entities/auth/walde-user';
import { toSiteOrigin } from '@/sdk/domain/entities/site-origin';
import type { ResolveSessionTokens } from '@/sdk/domain/interactors/auth/resolve-session-tokens';
import { FeedSession } from '@/sdk/domain/interactors/feeds/feed-session';
import type { IUserPoolSessionRegistry } from '@/sdk/domain/ports/out/user-pool-session';
import { SystemClock } from '../adapters/auth/system-clock';
import { BrowserWebSocketClientFactory } from '../adapters/browser-web-socket-client-factory';
import { AppSyncFeedTransportFactory } from '../adapters/feeds/appsync-feed-transport';
import { BrowserConnectivity } from '../adapters/feeds/browser-connectivity';
import { FrontendFeedManifestReader } from '../adapters/feeds/frontend-feed-manifest-reader';
import { SessionFeedTokenSource } from '../adapters/feeds/session-feed-token-source';

/** What a feed session takes from the page's client: the site, and the sessions `auth()` writes. */
export interface FeedSessionFactoryParams {
  readonly siteBaseUrl: string;
  readonly resolveSessionTokens: ResolveSessionTokens;
  readonly sessionRegistry: IUserPoolSessionRegistry;
  readonly mayHoldSession: () => boolean;
}

/** Reports an error as one nobody caught, without stopping the code that ran into it. */
function reportUncaught(error: unknown): void {
  setTimeout(() => {
    throw error;
  }, 0);
}

/** Builds the feed session of one page client, at its first subscription. */
export class FeedSessionFactory {
  private session: FeedSession | null = null;

  constructor(private readonly params: FeedSessionFactoryParams) {}

  shared(): FeedSession {
    this.session ??= this.create();
    return this.session;
  }

  private create(): FeedSession {
    const { siteBaseUrl, resolveSessionTokens, sessionRegistry, mayHoldSession } = this.params;
    const clock = new SystemClock();
    return new FeedSession({
      manifestReader: new FrontendFeedManifestReader({
        siteOrigin: toSiteOrigin(siteBaseUrl),
        fetch: (input, init) => fetch(input, init),
        clock,
      }),
      tokenSource: new SessionFeedTokenSource({ resolveSessionTokens, sessionRegistry, userMapper: new IdTokenUserMapper(), mayHoldSession }),
      transportFactory: new AppSyncFeedTransportFactory({
        webSockets: new BrowserWebSocketClientFactory(),
        isSupported: () => typeof globalThis.WebSocket === 'function',
        clock,
      }),
      connectivity: new BrowserConnectivity(typeof window !== 'undefined' && typeof window.addEventListener === 'function' ? window : null),
      clock,
      random: Math.random,
      reportError: reportUncaught,
    });
  }
}
