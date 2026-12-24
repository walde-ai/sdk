import { encodeBase64UrlJson } from '@/sdk/domain/entities/feed-token';
import type { IWebSocketClient } from '@/sdk/domain/ports/in/web-socket-client';
import type { IWebSocketClientFactory } from '@/sdk/domain/ports/in/web-socket-client-factory';
import type { IClock } from '@/sdk/domain/ports/out/clock';
import type {
  FeedConnectRequest,
  FeedSubscribeAnswer,
  FeedSubscribeRequest,
  FeedTransportSubscription,
  IFeedTransport,
  IFeedTransportFactory,
} from '@/sdk/domain/ports/out/feed-transport';
import {
  APPSYNC_CONNECTION_TIMEOUT_MS,
  APPSYNC_EVENTS_SUBPROTOCOL,
  APPSYNC_HEADER_SUBPROTOCOL_PREFIX,
  APPSYNC_REFUSED_ERROR,
  parseAppSyncFrame,
  type AppSyncAuthorization,
  type AppSyncFrame,
} from './appsync-realtime-protocol';

/** How long a connection or a subscription may stay unanswered before it counts as failed. */
const ANSWER_TIMEOUT_MS = 15_000;

export interface AppSyncFeedTransportDependencies {
  readonly webSockets: IWebSocketClientFactory;
  readonly isSupported: () => boolean;
  readonly clock: IClock;
}

/** Opens realtime connections to an AppSync Event API. */
export class AppSyncFeedTransportFactory implements IFeedTransportFactory {
  constructor(private readonly dependencies: AppSyncFeedTransportDependencies) {}

  isSupported(): boolean {
    return this.dependencies.isSupported();
  }

  connect(request: FeedConnectRequest): IFeedTransport {
    return new AppSyncFeedTransport(request, this.dependencies);
  }
}

interface OpenSubscription {
  readonly onEvent: (text: string) => void;
  answer: ((answer: FeedSubscribeAnswer) => void) | null;
  cancelTimeout: () => void;
}

function errorTypesOf(frame: AppSyncFrame): readonly unknown[] {
  return Array.isArray(frame.errors)
    ? frame.errors.map((error: unknown): unknown => (typeof error === 'object' && error !== null ? (error as { errorType?: unknown }).errorType : undefined))
    : [];
}

/** AppSync sends one event as a string, and documents a list of them too. */
function eventsOf(frame: AppSyncFrame): readonly string[] {
  const events: readonly unknown[] = Array.isArray(frame.event) ? frame.event : [frame.event];
  return events.filter((event): event is string => typeof event === 'string');
}

/**
 * One connection to an AppSync Event API over its WebSocket protocol, and
 * the only code of a page that knows it. It ends itself when nothing arrives
 * for as long as the acknowledgement allows.
 */
export class AppSyncFeedTransport implements IFeedTransport {
  readonly opened: Promise<boolean>;
  private readonly authorizationHost: string;
  private readonly subscriptions = new Map<string, OpenSubscription>();
  private socket: IWebSocketClient | null = null;
  /** How many subscriptions were asked for: an id is unique within its connection. */
  private asked = 0;
  private answerOpening: ((opened: boolean) => void) | null = null;
  private stage: 'opening' | 'open' | 'closed' = 'opening';
  private silenceMs = APPSYNC_CONNECTION_TIMEOUT_MS;
  private cancelTimer: (() => void) | null = null;

  constructor(
    private readonly request: FeedConnectRequest,
    private readonly dependencies: AppSyncFeedTransportDependencies,
  ) {
    this.authorizationHost = request.endpoint.httpHost;
    this.opened = new Promise((resolve) => {
      this.answerOpening = resolve;
    });
    this.watch(ANSWER_TIMEOUT_MS);
    this.open();
  }

  subscribe(request: FeedSubscribeRequest): FeedTransportSubscription {
    if (this.stage !== 'open') {
      return { answer: Promise.resolve('failed'), cancel: (): void => undefined };
    }
    this.asked += 1;
    const id = `feed-${this.asked}`;
    const answer = new Promise<FeedSubscribeAnswer>((resolve) => {
      this.subscriptions.set(id, {
        onEvent: request.onEvent,
        answer: resolve,
        cancelTimeout: this.dependencies.clock.schedule(() => {
          this.drop(id, 'failed');
          this.send({ type: 'unsubscribe', id });
        }, ANSWER_TIMEOUT_MS),
      });
    });
    this.send({ type: 'subscribe', id, channel: request.path, authorization: this.authorization(request.token) });
    return {
      answer,
      cancel: (): void => {
        if (this.drop(id, 'failed')) {
          this.send({ type: 'unsubscribe', id });
        }
      },
    };
  }

  close(): void {
    this.finish(false);
  }

  private authorization(token: string): AppSyncAuthorization {
    return { host: this.authorizationHost, Authorization: token };
  }

  private open(): void {
    const header = `${APPSYNC_HEADER_SUBPROTOCOL_PREFIX}${encodeBase64UrlJson(this.authorization(this.request.token))}`;
    let socket: IWebSocketClient;
    try {
      socket = this.dependencies.webSockets.create(this.request.endpoint.realtimeUrl, [APPSYNC_EVENTS_SUBPROTOCOL, header]);
    } catch {
      this.finish(false); // An address the runtime cannot connect to fails as an unreachable one does.
      return;
    }
    this.socket = socket;
    socket.onOpen(() => this.send({ type: 'connection_init' }));
    socket.onMessage((text) => this.receive(text));
    socket.onError(() => undefined); // A close follows every error, and says the same.
    socket.onClose(() => this.finish(true));
  }

  private receive(text: string): void {
    const frame = parseAppSyncFrame(text);
    if (frame === null || this.stage === 'closed') {
      return;
    }
    if (this.stage === 'open') {
      this.watch(this.silenceMs);
    }
    const id = typeof frame.id === 'string' ? frame.id : '';
    switch (frame.type) {
      case 'connection_ack':
        this.accept(frame);
        return;
      case 'connection_error':
        this.finish(true);
        return;
      case 'subscribe_success':
        if (!this.answer(id, 'accepted')) {
          this.send({ type: 'unsubscribe', id }); // It was cancelled before AppSync accepted it.
        }
        return;
      case 'subscribe_error':
        this.drop(id, errorTypesOf(frame).includes(APPSYNC_REFUSED_ERROR) ? 'refused' : 'failed');
        return;
      case 'data':
        for (const event of eventsOf(frame)) {
          this.subscriptions.get(id)?.onEvent(event);
        }
        return;
      default: // A keep-alive, and answers nobody waits for.
    }
  }

  private accept(frame: AppSyncFrame): void {
    if (this.stage !== 'opening') {
      return;
    }
    this.stage = 'open';
    if (typeof frame.connectionTimeoutMs === 'number' && frame.connectionTimeoutMs > 0) {
      this.silenceMs = frame.connectionTimeoutMs;
    }
    this.watch(this.silenceMs);
    this.answerOpening?.(true);
    this.answerOpening = null;
  }

  /** Answers a subscription, or `false` when nobody holds it any more. */
  private answer(id: string, answer: FeedSubscribeAnswer): boolean {
    const subscription = this.subscriptions.get(id);
    if (subscription === undefined) {
      return false;
    }
    subscription.cancelTimeout();
    subscription.answer?.(answer);
    subscription.answer = null;
    return true;
  }

  private drop(id: string, answer: FeedSubscribeAnswer): boolean {
    const held = this.answer(id, answer);
    this.subscriptions.delete(id);
    return held;
  }

  private send(frame: AppSyncFrame): void {
    if (this.stage !== 'closed') {
      this.socket?.send(JSON.stringify(frame));
    }
  }

  /** Ends the connection unless something arrives within `delayMs`. */
  private watch(delayMs: number): void {
    this.cancelTimer?.();
    this.cancelTimer = this.dependencies.clock.schedule(() => this.finish(true), delayMs);
  }

  private finish(lost: boolean): void {
    if (this.stage === 'closed') {
      return;
    }
    const wasOpen = this.stage === 'open';
    this.stage = 'closed';
    this.cancelTimer?.();
    this.cancelTimer = null;
    this.socket?.close();
    this.answerOpening?.(false);
    this.answerOpening = null;
    for (const id of [...this.subscriptions.keys()]) {
      this.drop(id, 'failed');
    }
    if (lost && wasOpen) {
      this.request.onLost();
    }
  }
}
