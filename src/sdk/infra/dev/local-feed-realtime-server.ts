import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';

import { parseFeedChannelPath } from '@/sdk/domain/entities/feed-address';
import type { FeedGateOperation } from '@/sdk/domain/entities/feed-gate';
import type { AdmitFeedSubscriber } from '@/sdk/domain/interactors/feeds/admit-feed-subscriber';
import type { IClock } from '@/sdk/domain/ports/out/clock';
import {
  APPSYNC_CONNECTION_TIMEOUT_MS,
  APPSYNC_EVENTS_SUBPROTOCOL,
  APPSYNC_GATE_FAILED_ERROR,
  APPSYNC_HEADER_SUBPROTOCOL_PREFIX,
  APPSYNC_REFUSED_ERROR,
  parseAppSyncFrame,
  type AppSyncFrame,
} from '@/sdk/infra/adapters/feeds/appsync-realtime-protocol';
import type { LocalFeedBroker } from './local-feed-broker';

/** Where a page connects to `walde dev`. */
export const LOCAL_FEEDS_REALTIME_PATH = '/_walde/dev/feeds/realtime';
/** How often the server shows that it is there, as AppSync does. */
const KEEP_ALIVE_MS = 60_000;

const REFUSAL_MESSAGE = 'You are not authorized to make this call.';

export interface LocalFeedRealtimeServerDependencies {
  readonly broker: LocalFeedBroker;
  readonly admission: AdmitFeedSubscriber;
  readonly clock: IClock;
  readonly log: (line: string) => void;
}

interface ProtocolError {
  readonly errorType: string;
  readonly message?: string;
}

/** The token in an `authorization` object, or the empty string, which the gate refuses. */
function tokenOf(authorization: unknown): string {
  const token = typeof authorization === 'object' && authorization !== null ? (authorization as { Authorization?: unknown }).Authorization : undefined;
  return typeof token === 'string' ? token : '';
}

/** The token of a connection, which travels in the name of a subprotocol. */
function connectionTokenOf(request: IncomingMessage): string {
  const protocols = (request.headers['sec-websocket-protocol'] ?? '').split(',').map((protocol): string => protocol.trim());
  const header = protocols.find((protocol): boolean => protocol.startsWith(APPSYNC_HEADER_SUBPROTOCOL_PREFIX));
  try {
    return tokenOf(JSON.parse(Buffer.from((header ?? '').slice(APPSYNC_HEADER_SUBPROTOCOL_PREFIX.length), 'base64url').toString('utf8')));
  } catch {
    return '';
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * Serves the realtime protocol of AppSync Events to the pages of `walde
 * dev`. The site's own gate decides who connects and who listens, with the
 * local user pools, and the broker delivers. Unlike AppSync it tells the
 * developer in the terminal why somebody was refused.
 */
export class LocalFeedRealtimeServer {
  private readonly sockets = new WebSocketServer({
    noServer: true,
    handleProtocols: (protocols) => (protocols.has(APPSYNC_EVENTS_SUBPROTOCOL) ? APPSYNC_EVENTS_SUBPROTOCOL : false),
  });

  constructor(private readonly dependencies: LocalFeedRealtimeServerDependencies) {}

  /** Takes over a connection whose path is `LOCAL_FEEDS_REALTIME_PATH`. */
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    this.sockets.handleUpgrade(request, socket, head, (client) => {
      new LocalFeedConnection(client, connectionTokenOf(request), this.dependencies).serve();
    });
  }

  /** Ends every connection at once: a server does not stop while one is open. */
  stop(): void {
    for (const client of this.sockets.clients) {
      client.terminate();
    }
    this.sockets.close();
  }
}

/** One page's connection. */
class LocalFeedConnection {
  private readonly subscriptions = new Map<string, () => void>();
  private accepted = false;
  private cancelKeepAlive: (() => void) | null = null;

  constructor(
    private readonly client: WebSocket,
    private readonly token: string,
    private readonly dependencies: LocalFeedRealtimeServerDependencies,
  ) {}

  serve(): void {
    this.client.on('message', (data) => void this.receive(data.toString()));
    this.client.on('error', () => undefined); // A close follows.
    this.client.on('close', () => {
      this.cancelKeepAlive?.();
      for (const stop of this.subscriptions.values()) {
        stop();
      }
      this.subscriptions.clear();
    });
  }

  private async receive(message: string): Promise<void> {
    const frame = parseAppSyncFrame(message);
    if (frame === null) {
      return;
    }
    const id = text(frame.id);
    if (frame.type === 'connection_init') {
      await this.connect();
    } else if (!this.accepted) {
      return;
    } else if (frame.type === 'subscribe') {
      await this.subscribe(id, text(frame.channel), tokenOf(frame.authorization));
    } else if (frame.type === 'unsubscribe') {
      this.unsubscribe(id);
    } else if (frame.type === 'publish') {
      this.send({ type: 'publish_error', id, errors: [{ errorType: APPSYNC_REFUSED_ERROR }] });
    }
  }

  private async connect(): Promise<void> {
    const refusal = await this.ask('connect', '', '', this.token);
    if (refusal !== null) {
      this.send({ type: 'connection_error', errors: [refusal] });
      this.client.close(1000);
      return;
    }
    this.accepted = true;
    this.send({ type: 'connection_ack', connectionTimeoutMs: APPSYNC_CONNECTION_TIMEOUT_MS });
    this.keepAlive();
  }

  private async subscribe(id: string, channel: string, token: string): Promise<void> {
    const feed = parseFeedChannelPath(channel)?.feed ?? channel.split('/')[1] ?? '';
    const refusal = await this.ask('subscribe', feed, channel, token);
    if (refusal !== null) {
      this.send({ type: 'subscribe_error', id, errors: [refusal] });
      return;
    }
    if (this.client.readyState !== this.client.OPEN) {
      return; // The page left while the gate decided.
    }
    this.subscriptions.get(id)?.();
    this.subscriptions.set(id, this.dependencies.broker.listenToPath(channel, (envelope) => {
      this.send({ type: 'data', id, event: JSON.stringify(envelope) });
    }));
    this.send({ type: 'subscribe_success', id });
  }

  private unsubscribe(id: string): void {
    const stop = this.subscriptions.get(id);
    if (stop === undefined) {
      this.send({ type: 'unsubscribe_error', id, errors: [{ errorType: 'UnknownOperationError', message: `Unknown operation id ${id}` }] });
      return;
    }
    stop();
    this.subscriptions.delete(id);
    this.send({ type: 'unsubscribe_success', id });
  }

  /** Asks the gate, logs what it decided, and answers the error AppSync sends, or `null` for a caller it admitted. */
  private async ask(operation: FeedGateOperation, feed: string, path: string, token: string): Promise<ProtocolError | null> {
    const admission = await this.dependencies.admission.execute({ operation, feed, path, token });
    const subject = operation === 'connect' ? 'connection' : feed;
    if (admission.kind === 'admitted') {
      if (operation === 'subscribe') {
        this.dependencies.log(`[feed] ${feed} subscribed by ${admission.callerId === '' ? 'anonymous' : admission.callerId}`);
      }
      return null;
    }
    if (admission.kind === 'refused') {
      this.dependencies.log(`[feed] ${subject} refused: ${admission.detail}`);
      return { errorType: APPSYNC_REFUSED_ERROR, message: REFUSAL_MESSAGE };
    }
    this.dependencies.log(`[feed] ${subject} refused: ${admission.error.message}`);
    return { errorType: APPSYNC_GATE_FAILED_ERROR, message: admission.error.message };
  }

  private keepAlive(): void {
    this.cancelKeepAlive = this.dependencies.clock.schedule(() => {
      this.send({ type: 'ka' });
      this.keepAlive();
    }, KEEP_ALIVE_MS);
  }

  private send(frame: AppSyncFrame): void {
    if (this.client.readyState === this.client.OPEN) {
      this.client.send(JSON.stringify(frame));
    }
  }
}
