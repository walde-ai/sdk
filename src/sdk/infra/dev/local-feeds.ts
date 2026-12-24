import { randomUUID } from 'node:crypto';
import type * as http from 'node:http';
import type { Duplex } from 'node:stream';

import type { CloudApiAuthRule } from '@/sdk/domain/entities/cloud-api-auth-rule';
import type { FeedParams } from '@/sdk/domain/entities/feed-address';
import type { FeedDefinition } from '@/sdk/domain/entities/feed-definition';
import type { WaldeFeed } from '@/sdk/domain/entities/feed';
import { FEEDS_MANIFEST_API_VERSION, publicFeedOf, type PublicFeed, type PublicFeedsManifest } from '@/sdk/domain/entities/feed-manifest';
import { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { WaldeFeedMessageError, type WaldeFeedPublishError } from '@/sdk/domain/errors';
import type { AdmitFeedSubscriber } from '@/sdk/domain/interactors/feeds/admit-feed-subscriber';
import { PublishFeedMessage } from '@/sdk/domain/interactors/feeds/publish-feed-message';
import type { IClock } from '@/sdk/domain/ports/out/clock';
import { ok } from '@/std';
import type { LocalFeedBroker } from './local-feed-broker';
import { LOCAL_FEEDS_REALTIME_PATH, LocalFeedRealtimeServer } from './local-feed-realtime-server';
import { LOCAL_FEEDS_ROUTE_PREFIX } from '@/sdk/infra/adapters/local-feed-http-client';

/** A feed the server loaded, with its rule read against the local user pools. */
export interface LocalFeed {
  readonly definition: FeedDefinition;
  readonly rule: CloudApiAuthRule;
}

export interface LocalFeedsDependencies {
  readonly feeds: readonly LocalFeed[];
  readonly port: number;
  readonly broker: LocalFeedBroker;
  readonly admission: AdmitFeedSubscriber;
  readonly clock: IClock;
  readonly log: (line: string) => void;
}

/** What a route answers: a status and a flat JSON document. */
interface RouteAnswer {
  readonly status: number;
  readonly body: Readonly<Record<string, unknown>>;
}

/** How often an open `GET` writes an empty line, which a reader skips: a client gives up on a body that stays silent for minutes. */
const HEARTBEAT_MS = 60_000;

const MESSAGES_ROUTE_PATTERN = new RegExp(`^${LOCAL_FEEDS_ROUTE_PREFIX}([a-z0-9-]+)/messages$`);

function refusal(status: 400 | 404 | 500, code: string, error: string): RouteAnswer {
  return { status, body: { code, error } };
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** How the start line names who may listen: `public`, or the pools, and `optional` when a user is not required. */
function audienceOf(feed: PublicFeed): string {
  if (feed.mode === 'public') {
    return 'public';
  }
  return feed.mode === 'optional' ? [...feed.pools, 'optional'].join(', ') : feed.pools.join(', ');
}

/**
 * The feeds of a project under `walde dev`: the public manifest, the
 * realtime server the pages connect to, and the two routes behind `walde
 * feed publish` and `walde feed listen`. The routes exist here alone, so no
 * command can publish to a deployed site or listen on one.
 */
export class LocalFeeds {
  private readonly feeds: ReadonlyMap<string, LocalFeed>;
  private readonly realtime: LocalFeedRealtimeServer;
  private readonly openListeners = new Set<http.ServerResponse>();

  constructor(private readonly dependencies: LocalFeedsDependencies) {
    const { feeds, broker, admission, clock, log } = dependencies;
    this.feeds = new Map(feeds.map((feed) => [feed.definition.name, feed]));
    this.realtime = new LocalFeedRealtimeServer({ broker, admission, clock, log });
  }

  /** The start line of the server, or the empty string without feeds. */
  summary(): string {
    const feeds = this.manifest().feeds.map((feed): string => `${feed.name} (${audienceOf(feed)})`);
    return feeds.length === 0 ? '' : `Feeds: ${feeds.join(', ')}`;
  }

  manifest(): PublicFeedsManifest {
    const feeds = [...this.feeds.values()].map(({ definition, rule }) => publicFeedOf(definition.name, rule)).sort((left, right) => (left.name < right.name ? -1 : 1));
    const host = feeds.length === 0 ? '' : `localhost:${this.dependencies.port}`;
    return {
      apiVersion: FEEDS_MANIFEST_API_VERSION,
      httpHost: host,
      realtimeUrl: host === '' ? '' : `ws://${host}${LOCAL_FEEDS_REALTIME_PATH}`,
      feeds,
    };
  }

  /** Takes a WebSocket connection over, or answers `false` for one that is for something else. */
  handleUpgrade(request: http.IncomingMessage, socket: Duplex, head: Buffer): boolean {
    if ((request.url ?? '').split('?')[0] !== LOCAL_FEEDS_REALTIME_PATH) {
      return false;
    }
    this.realtime.handleUpgrade(request, socket, head);
    return true;
  }

  /** Answers a request under `LOCAL_FEEDS_ROUTE_PREFIX`. A `GET` stays open and writes one JSON line for each message. */
  async handleRequest(request: http.IncomingMessage, readBody: () => Promise<string | undefined>, response: http.ServerResponse): Promise<number> {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const answer = await this.answer(request.method ?? 'GET', url, readBody, response);
    if (answer === null) {
      return 200;
    }
    response.statusCode = answer.status;
    response.setHeader('Content-Type', 'application/json');
    response.setHeader('Cache-Control', 'no-store');
    response.end(JSON.stringify(answer.body));
    return answer.status;
  }

  /** Ends every open connection: the HTTP server waits for them otherwise. */
  stop(): void {
    this.realtime.stop();
    for (const response of this.openListeners) {
      response.end();
    }
    this.openListeners.clear();
  }

  private async answer(method: string, url: URL, readBody: () => Promise<string | undefined>, response: http.ServerResponse): Promise<RouteAnswer | null> {
    const name = MESSAGES_ROUTE_PATTERN.exec(url.pathname)?.[1];
    if (name === undefined || (method !== 'GET' && method !== 'POST')) {
      return refusal(404, 'not-found', 'Not found');
    }
    const feed = this.feeds.get(name);
    if (feed === undefined) {
      const names = [...this.feeds.keys()].sort();
      return refusal(404, 'unknown-feed', `This project declares no feed named '${name}'. ${names.length > 0 ? `Feeds: ${names.join(', ')}.` : 'It declares none.'}`);
    }
    return method === 'POST' ? await this.publish(feed.definition, await readBody()) : this.listen(feed.definition, url.searchParams.get('params'), response);
  }

  private async publish(definition: FeedDefinition, rawBody: string | undefined): Promise<RouteAnswer> {
    const body = this.parse(rawBody ?? '');
    if (!isJsonObject(body) || !isJsonObject(body.message)) {
      return refusal(400, 'invalid-body', 'The body of a publication must be a JSON object with "message", the message, and "params" for a feed that has parameters.');
    }
    if (definition.parameters && body.params === undefined) {
      return refusal(400, 'params-required', `Feed '${definition.name}' has parameters; pass --params with a JSON object.`);
    }
    let subscriptions = 0;
    const published = await new PublishFeedMessage({
      publisher: {
        publish: async (publication) => {
          subscriptions = this.dependencies.broker.deliver(publication);
          return ok(undefined);
        },
      },
      // The developer's own terminal publishes, so it holds the grant a task would declare.
      grants: WaldeGrantSet.fromPermissions([(definition.feedClass as unknown as typeof WaldeFeed).grant().publish()], 'walde feed publish'),
      now: () => new Date(this.dependencies.clock.nowMs()),
      newId: () => randomUUID(),
    }).execute({ definition, params: body.params, message: body.message });
    return published.isErr() ? this.refusedValue(definition, published.unwrapErr()) : { status: 200, body: { ...published.unwrap(), subscriptions } };
  }

  private listen(definition: FeedDefinition, rawParams: string | null, response: http.ServerResponse): RouteAnswer | null {
    let params: FeedParams | null = null;
    if (rawParams !== null) {
      const read = definition.readParams(this.parse(rawParams));
      if (read.isErr()) {
        return this.refusedValue(definition, read.unwrapErr());
      }
      params = read.unwrap();
    }
    response.statusCode = 200;
    response.setHeader('Content-Type', 'application/x-ndjson');
    response.setHeader('Cache-Control', 'no-store');
    response.flushHeaders();
    const stop = this.dependencies.broker.listenToFeed(definition.name, params, (messageParams, { id, publishedAt, message }) => {
      response.write(`${JSON.stringify({ id, publishedAt, params: messageParams, message })}\n`);
    });
    let cancelHeartbeat = (): void => undefined;
    const beat = (): void => {
      cancelHeartbeat = this.dependencies.clock.schedule(() => {
        response.write('\n');
        beat();
      }, HEARTBEAT_MS);
    };
    beat();
    this.openListeners.add(response);
    response.on('close', () => {
      stop();
      cancelHeartbeat();
      this.openListeners.delete(response);
    });
    return null;
  }

  /** The refusal of a value as the terminal prints it, in the words of the feed's own schema. */
  private refusedValue(definition: FeedDefinition, error: WaldeFeedMessageError | WaldeFeedPublishError): RouteAnswer {
    const text = error.message.replace(`The feed "${definition.name}"`, `Feed '${definition.name}'`).replace(/\.$/, '');
    return error instanceof WaldeFeedMessageError ? refusal(400, error.reason, text) : refusal(500, error.reason, text);
  }

  /** The JSON value, or `null` for text that is none, which every reader refuses. */
  private parse(value: string): unknown {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
}
