import { err, ok, type Result } from '@/std';
import { feedGenerationEndMs, parseFeedChannelPath, type FeedParams } from '@/sdk/domain/entities/feed-address';
import type { PublicFeed, PublicFeedsManifest } from '@/sdk/domain/entities/feed-manifest';
import type { WaldeFeedMessageInfo, WaldeFeedState, WaldeFeedSubscription } from '@/sdk/domain/entities/feed-subscription';
import { decodeFeedToken } from '@/sdk/domain/entities/feed-token';
import { WaldeNetworkError, type WaldeError } from '@/sdk/domain/errors';
import type { WaldeFeedError } from '@/sdk/domain/errors/walde-feed-error';
import type { IClock } from '@/sdk/domain/ports/out/clock';
import type { FeedManifestReading, IFeedManifestReader } from '@/sdk/domain/ports/out/feed-manifest-reader';
import type { FeedCaller, FeedCallerRequest, IFeedTokenSource } from '@/sdk/domain/ports/out/feed-token-source';
import type {
  FeedConnectRequest,
  FeedSubscribeAnswer,
  FeedSubscribeRequest,
  FeedTransportSubscription,
  IFeedTransport,
  IFeedTransportFactory,
} from '@/sdk/domain/ports/out/feed-transport';
import { FeedSession } from '../feed-session';

/** Lets every promise that is ready settle. */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 40; turn += 1) {
    await Promise.resolve();
  }
}

/** The start of a generation, so that a test counts its 900 seconds from zero. */
export const GENERATION = 1_998_000;
export const GENERATION_START_MS = feedGenerationEndMs(GENERATION - 1);

/** A clock that runs only when a test moves it, timer by timer. */
export class ManualClock implements IClock {
  private readonly timers = new Set<{ readonly dueMs: number; readonly run: () => void }>();

  constructor(public currentMs: number = GENERATION_START_MS) {}

  nowMs(): number {
    return this.currentMs;
  }

  schedule(callback: () => void, delayMs: number): () => void {
    const timer = { dueMs: this.currentMs + Math.max(0, delayMs), run: callback };
    this.timers.add(timer);
    return (): void => {
      this.timers.delete(timer);
    };
  }

  /** How long until the next timer, for a test that asserts a delay. */
  nextDelayMs(): number | null {
    const dues = [...this.timers].map((timer) => timer.dueMs);
    return dues.length === 0 ? null : Math.min(...dues) - this.currentMs;
  }

  async advance(ms: number): Promise<void> {
    const until = this.currentMs + ms;
    for (;;) {
      await settle();
      const [next] = [...this.timers].filter((timer) => timer.dueMs <= until).sort((left, right) => left.dueMs - right.dueMs);
      if (next === undefined) {
        break;
      }
      this.timers.delete(next);
      this.currentMs = Math.max(this.currentMs, next.dueMs);
      next.run();
    }
    this.currentMs = until;
    await settle();
  }
}

/** One subscription a session asked a connection for. */
export class FakeSubscription implements FeedTransportSubscription {
  readonly answer: Promise<FeedSubscribeAnswer>;
  cancelled = false;
  /** Whether the answer was a refusal or a failure, after which a connection holds nothing. */
  over = false;
  private resolve: (answer: FeedSubscribeAnswer) => void = () => undefined;

  constructor(readonly request: FeedSubscribeRequest) {
    this.answer = new Promise((resolve) => {
      this.resolve = resolve;
    });
  }

  get generation(): number {
    return parseFeedChannelPath(this.request.path)?.generation ?? Number.NaN;
  }

  /** The ID token the page presented. */
  get idToken(): string {
    return decodeFeedToken(this.request.token)?.idToken ?? 'unreadable';
  }

  async reply(answer: FeedSubscribeAnswer): Promise<void> {
    this.over = answer !== 'accepted';
    this.resolve(answer);
    await settle();
  }

  cancel(): void {
    this.cancelled = true;
    this.resolve('failed');
  }

  /** Delivers a message, as long as the page listens. */
  send(id: string, message: Record<string, unknown> = {}, publishedAt = '2026-12-22T10:15:30.123Z'): void {
    if (!this.cancelled) {
      this.request.onEvent(JSON.stringify({ v: 1, id, publishedAt, message }));
    }
  }
}

export class FakeConnection implements IFeedTransport {
  readonly opened: Promise<boolean>;
  readonly subscriptions: FakeSubscription[] = [];
  closed = false;
  private resolveOpened: (opened: boolean) => void = () => undefined;

  constructor(readonly request: FeedConnectRequest, private readonly answers: () => FeedSubscribeAnswer | null) {
    this.opened = new Promise((resolve) => {
      this.resolveOpened = resolve;
    });
  }

  async answer(opened: boolean): Promise<void> {
    this.resolveOpened(opened);
    await settle();
  }

  subscribe(request: FeedSubscribeRequest): FeedTransportSubscription {
    const subscription = new FakeSubscription(request);
    this.subscriptions.push(subscription);
    const answer = this.answers();
    if (answer !== null) {
      void subscription.reply(answer);
    }
    return subscription;
  }

  close(): void {
    this.closed = true;
    this.resolveOpened(false);
  }

  /** The other side closes the connection, or it falls silent. */
  async lose(): Promise<void> {
    this.request.onLost();
    await settle();
  }

  /** The newest subscription. */
  get last(): FakeSubscription {
    return this.subscriptions[this.subscriptions.length - 1];
  }

  /** The subscriptions the page still has on this connection. */
  get held(): readonly FakeSubscription[] {
    return this.subscriptions.filter((subscription) => !subscription.cancelled && !subscription.over);
  }
}

export class FakeTransportFactory implements IFeedTransportFactory {
  readonly connections: FakeConnection[] = [];
  supported = true;
  /** How a connection is answered, or `null` for a test that answers it itself. */
  connects: boolean | null = true;
  /** How a subscription is answered, or `null` for a test that answers it itself. */
  accepts: FeedSubscribeAnswer | null = 'accepted';

  isSupported(): boolean {
    return this.supported;
  }

  connect(request: FeedConnectRequest): IFeedTransport {
    const connection = new FakeConnection(request, () => this.accepts);
    this.connections.push(connection);
    if (this.connects !== null) {
      void connection.answer(this.connects);
    }
    return connection;
  }

  get last(): FakeConnection {
    return this.connections[this.connections.length - 1];
  }
}

export const PUBLIC_FEED: PublicFeed = { name: 'announcements', mode: 'public', pools: [] };
export const PRIVATE_FEED: PublicFeed = { name: 'order-status', mode: 'required', pools: ['customers', 'staff'] };
export const OPTIONAL_FEED: PublicFeed = { name: 'live-prices', mode: 'optional', pools: ['customers'] };

export function manifestOf(...feeds: PublicFeed[]): PublicFeedsManifest {
  return { apiVersion: '2026-12-22', httpHost: 'abc.appsync-api.eu-central-1.amazonaws.com', realtimeUrl: 'wss://abc.appsync-realtime-api.eu-central-1.amazonaws.com/event/realtime', feeds };
}

export class FakeManifestReader implements IFeedManifestReader {
  reads = 0;
  manifest: PublicFeedsManifest | null = manifestOf(PUBLIC_FEED, PRIVATE_FEED, OPTIONAL_FEED);
  clockOffsetMs = 0;
  unanswered = false;

  async read(): Promise<Result<FeedManifestReading, WaldeError>> {
    this.reads += 1;
    return this.unanswered
      ? err(new WaldeNetworkError('The site did not answer for its feeds.', new Error('offline')))
      : ok({ manifest: this.manifest, clockOffsetMs: this.clockOffsetMs });
  }
}

/** The sessions of a page: one user for each pool, or none. */
export class FakeTokenSource implements IFeedTokenSource {
  readonly requests: FeedCallerRequest[] = [];
  readonly users = new Map<string, string>();
  readonly watched = new Map<string, () => void>();
  unread = false;
  private issued = 0;

  async callerFor(request: FeedCallerRequest): Promise<Result<FeedCaller, WaldeError>> {
    this.requests.push(request);
    if (this.unread) {
      return err(new WaldeNetworkError('Cognito did not answer.', new Error('throttled')));
    }
    for (const pool of request.pools) {
      const userId = this.users.get(pool);
      if (userId !== undefined) {
        this.issued += 1;
        return ok({ userId, idToken: `${userId}-token-${this.issued}` });
      }
    }
    return ok({ userId: '', idToken: '' });
  }

  onChange(pool: string, listener: () => void): () => void {
    this.watched.set(pool, listener);
    return (): void => {
      this.watched.delete(pool);
    };
  }

  /** Signs a user in to a pool, or out of it with `null`. */
  async signIn(pool: string, userId: string | null): Promise<void> {
    if (userId === null) {
      this.users.delete(pool);
    } else {
      this.users.set(pool, userId);
    }
    this.watched.get(pool)?.();
    await settle();
  }
}

/** What the listeners of one subscription heard, in order. */
export interface Heard {
  readonly events: string[];
  readonly messages: Array<{ readonly message: Readonly<Record<string, unknown>>; readonly info: WaldeFeedMessageInfo }>;
  readonly errors: WaldeFeedError[];
  readonly states: WaldeFeedState[];
  readonly subscription: WaldeFeedSubscription;
}

export class FeedWorld {
  readonly clock = new ManualClock();
  readonly manifests = new FakeManifestReader();
  readonly tokens = new FakeTokenSource();
  readonly transports = new FakeTransportFactory();
  readonly reported: unknown[] = [];
  onlineListeners = new Set<() => void>();
  /** What the next random draws answer; the last one stays. */
  draws: number[] = [0];
  readonly session = new FeedSession({
    manifestReader: this.manifests,
    tokenSource: this.tokens,
    transportFactory: this.transports,
    connectivity: {
      onOnline: (listener) => {
        this.onlineListeners.add(listener);
        return () => this.onlineListeners.delete(listener);
      },
    },
    clock: this.clock,
    random: () => (this.draws.length > 1 ? this.draws.shift() ?? 0 : this.draws[0]),
    reportError: (error) => this.reported.push(error),
  });

  /** Subscribes and records everything the listeners hear. */
  listen(feed: string, params: FeedParams = {}): Heard {
    const events: string[] = [];
    const messages: Heard['messages'] = [];
    const errors: WaldeFeedError[] = [];
    const states: WaldeFeedState[] = [];
    const subscription = this.session.subscribe({
      feed,
      params,
      onMessage: (message, info) => {
        events.push(`message:${info.id}`);
        messages.push({ message, info });
      },
      listeners: {
        onSync: ({ reason }) => events.push(`sync:${reason}`),
        onState: (state) => {
          events.push(state);
          states.push(state);
        },
        onError: (error) => {
          events.push(`error:${error.reason}`);
          errors.push(error);
        },
      },
    });
    return { events, messages, errors, states, subscription };
  }

  async comeOnline(): Promise<void> {
    for (const listener of [...this.onlineListeners]) {
      listener();
    }
    await settle();
  }
}
