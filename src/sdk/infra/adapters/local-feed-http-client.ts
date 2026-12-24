import { WaldeConfigurationError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import type {
  ILocalFeedClient,
  LocalFeedListenRequest,
  LocalFeedMessageDocument,
  LocalFeedPublishDocument,
  LocalFeedPublishRequest,
} from '@/sdk/domain/ports/out/local-feed-client';
import { LocalTriggerHttpClient, parseRouteDocument, type FetchLike, type LocalRouteRequest } from './local-trigger-http-client';

/** The prefix of the local feed routes: `POST` and `GET /_walde/dev/feeds/<name>/messages`. */
export const LOCAL_FEEDS_ROUTE_PREFIX = '/_walde/dev/feeds/';

export interface LocalFeedHttpClientParams {
  readonly baseUrl: string;
  readonly fetchImpl: FetchLike;
}

function isPublication(document: Record<string, unknown> | undefined): document is Record<string, unknown> & LocalFeedPublishDocument {
  return document !== undefined && typeof document.id === 'string' && typeof document.publishedAt === 'string' && typeof document.subscriptions === 'number';
}

/** The complete lines of a text that arrives in pieces. */
async function* linesOf(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let pending = '';
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    pending += decoder.decode(chunk, { stream: true });
    const lines = pending.split('\n');
    pending = lines.pop() ?? '';
    yield* lines.filter((line): boolean => line.length > 0);
  }
}

/**
 * Publishes to the feeds of the running `walde dev` and listens to them. It
 * is built over the transport of the trigger route's client, so a failure
 * reads the same whichever local route answered it.
 */
export class LocalFeedHttpClient implements ILocalFeedClient {
  private readonly transport: LocalTriggerHttpClient;

  constructor(private readonly params: LocalFeedHttpClientParams) {
    this.transport = new LocalTriggerHttpClient(params);
  }

  async publish(request: LocalFeedPublishRequest): Promise<LocalFeedPublishDocument> {
    const route: LocalRouteRequest = {
      ...this.routeOf(request),
      body: JSON.stringify({ ...(request.params === null ? {} : { params: request.params }), message: request.message }),
    };
    const response = await this.transport.post(route);
    if (response.status !== 200) {
      throw this.transport.refusalOf(response, route, { fallbackMessage: `walde dev refuses the feed "${request.feed}".`, details: { feed: request.feed } });
    }
    if (!isPublication(response.document)) {
      throw new WaldeUnexpectedError(`walde dev answered a body that is not a publication for ${route.subject}`, new Error(response.text.slice(0, 500)));
    }
    return response.document;
  }

  async listen(request: LocalFeedListenRequest): Promise<void> {
    const route = this.routeOf(request);
    const query = request.params === null ? '' : `?params=${encodeURIComponent(JSON.stringify(request.params))}`;
    let response: Response;
    try {
      response = await this.params.fetchImpl(`${this.params.baseUrl}${route.path}${query}`, { signal: request.signal });
    } catch (error) {
      if (request.signal.aborted) {
        return;
      }
      throw new WaldeConfigurationError(`walde dev is not running on port ${request.port}. Start it with: walde dev`, {
        port: request.port,
        transportError: error instanceof Error ? error.message : String(error),
      });
    }
    if (response.status !== 200 || response.body === null) {
      const text = await response.text();
      throw this.transport.refusalOf({ status: response.status, text, document: parseRouteDocument(text, response.status, route.subject) }, route, {
        fallbackMessage: `walde dev refuses the feed "${request.feed}".`,
        details: { feed: request.feed },
      });
    }
    request.onListening();
    try {
      for await (const line of linesOf(response.body)) {
        request.onMessage(JSON.parse(line) as LocalFeedMessageDocument);
      }
    } catch (error) {
      if (!request.signal.aborted && !(error instanceof TypeError)) {
        throw error; // Only a connection that broke is what `walde dev` leaves behind when it stops.
      }
    }
    if (!request.signal.aborted) {
      throw new WaldeConfigurationError('walde dev stopped.', { port: request.port });
    }
  }

  private routeOf(request: { readonly feed: string; readonly port: number }): LocalRouteRequest {
    return {
      path: `${LOCAL_FEEDS_ROUTE_PREFIX}${encodeURIComponent(request.feed)}/messages`,
      port: request.port,
      subject: `the feed "${request.feed}"`,
    };
  }
}
