import { canonicalFeedParams, type FeedParams } from '@/sdk/domain/entities/feed-address';
import type { PublicFeed, PublicFeedsManifest } from '@/sdk/domain/entities/feed-manifest';
import type { WaldeFeedSubscription } from '@/sdk/domain/entities/feed-subscription';
import { encodeFeedToken } from '@/sdk/domain/entities/feed-token';
import { WaldeConfigurationError } from '@/sdk/domain/errors/walde-configuration-error';
import type { IClock } from '@/sdk/domain/ports/out/clock';
import type { IConnectivity } from '@/sdk/domain/ports/out/connectivity';
import type { IFeedManifestReader } from '@/sdk/domain/ports/out/feed-manifest-reader';
import type { IFeedTokenSource } from '@/sdk/domain/ports/out/feed-token-source';
import type { IFeedTransport, IFeedTransportFactory } from '@/sdk/domain/ports/out/feed-transport';
import { ANY_TOKEN_AGE_MS } from '@/sdk/domain/ports/out/user-pool-session';
import { FeedRenewalSchedule } from './feed-renewal-schedule';
import { feedRetryDelayMs } from './feed-retry-delay';
import { FeedStream, feedErrorOf, type FeedStreamSubscriber } from './feed-stream';

/** How many streams a page listens to at most: half of what AppSync allows on one connection, because a renewal holds two. */
export const FEED_MAX_STREAMS = 100;
/** How long the connection stays open after the last subscription ended, so that moving between two pages keeps it. */
const IDLE_CLOSE_MS = 10_000;

export interface FeedSessionDependencies {
  readonly manifestReader: IFeedManifestReader;
  readonly tokenSource: IFeedTokenSource;
  readonly transportFactory: IFeedTransportFactory;
  readonly connectivity: IConnectivity;
  readonly clock: IClock;
  /** A number from 0 up to 1, never 1 itself. */
  readonly random: () => number;
  /** Where the error of a page's listener goes, so that it stops nobody else. */
  readonly reportError: (error: unknown) => void;
}

export interface FeedSubscribeInput extends FeedStreamSubscriber {
  readonly feed: string;
  readonly params: FeedParams;
}

/**
 * Where the connection stands: `idle` without one, `connecting` while one is
 * made, `open`, and `waiting` for the next attempt.
 */
type FeedConnectionPhase = 'idle' | 'connecting' | 'open' | 'waiting';

/**
 * The feeds of one page: one connection, and one `FeedStream` for each feed
 * and set of parameters, shared by the subscriptions that ask for the same.
 * It connects at the first subscription, connects again whenever the
 * connection is lost, and closes it when nobody has listened for a while.
 */
export class FeedSession {
  private readonly streams = new Map<string, FeedStream>();
  private readonly schedule: FeedRenewalSchedule;
  private readonly watchedPools = new Map<string, () => void>();
  private phase: FeedConnectionPhase = 'idle';
  private transport: IFeedTransport | null = null;
  private feeds: ReadonlyMap<string, PublicFeed> = new Map();
  private clockOffsetMs = 0;
  private failures = 0;
  private cancelTimer: (() => void) | null = null;
  private stopWatchingNetwork: (() => void) | null = null;
  private manifestRead: Promise<PublicFeedsManifest | null | 'unanswered'> | null = null;
  /** Grows with each connection attempt, so that the answer to an older one is dropped. */
  private attempt = 0;

  constructor(private readonly dependencies: FeedSessionDependencies) {
    this.schedule = new FeedRenewalSchedule(dependencies.random);
  }

  /** Starts a subscription and returns at once; its listeners are called later. */
  subscribe(input: FeedSubscribeInput): WaldeFeedSubscription {
    if (!this.dependencies.transportFactory.isSupported()) {
      throw new WaldeConfigurationError('Listening to a feed needs a runtime with a global WebSocket: a browser, or Node 22 and later.', { feed: input.feed });
    }
    const key = `${input.feed}:${canonicalFeedParams(input.params)}`;
    const shared = this.streams.get(key);
    if (shared !== undefined) {
      return { unsubscribe: shared.add(input) };
    }
    if (this.streams.size >= FEED_MAX_STREAMS) {
      return this.refuse(input);
    }
    const stream = this.open(key, input);
    const unsubscribe = stream.add(input);
    this.serve(stream);
    return { unsubscribe };
  }

  private refuse(input: FeedSubscribeInput): WaldeFeedSubscription {
    let active = true;
    const tell = (call: () => void): void => {
      if (!active) {
        return;
      }
      try {
        call();
      } catch (error) {
        this.dependencies.reportError(error);
      }
    };
    queueMicrotask((): void => {
      tell(() => input.listeners.onState?.('disconnected'));
      tell(() => input.listeners.onError?.(feedErrorOf('too-many-subscriptions', input.feed)));
    });
    return { unsubscribe: (): void => { active = false; } };
  }

  private open(key: string, input: FeedSubscribeInput): FeedStream {
    const { clock, random, tokenSource, reportError } = this.dependencies;
    const stream = new FeedStream(input.feed, input.params, {
      clock,
      random,
      tokenSource,
      reportError,
      schedule: this.schedule,
      readManifestAgain: async () => await this.readManifest() !== 'unanswered',
      onEnded: () => this.forget(key),
    });
    this.streams.set(key, stream);
    const known = this.feeds.get(input.feed);
    if (known !== undefined) {
      stream.describe(known);
    }
    return stream;
  }

  /** Gives a new stream the connection, or makes one. */
  private serve(stream: FeedStream): void {
    if (this.phase === 'idle') {
      this.stopWatchingNetwork = this.dependencies.connectivity.onOnline(() => this.retryNow());
      void this.connect();
      return;
    }
    if (this.phase === 'open' && this.transport !== null) {
      this.stopTimer();
      this.watchPools();
      this.attach(stream, this.transport);
    }
  }

  private attach(stream: FeedStream, transport: IFeedTransport): void {
    stream.attach({ transport, siteNowMs: () => this.dependencies.clock.nowMs() + this.clockOffsetMs });
  }

  private forget(key: string): void {
    this.streams.delete(key);
    this.watchPools();
    if (this.streams.size > 0) {
      return;
    }
    if (this.phase === 'open') {
      this.startTimer(IDLE_CLOSE_MS, () => this.rest());
    } else {
      this.rest();
    }
  }

  /** Closes the connection, or gives up making one, until the next subscription. */
  private rest(): void {
    this.attempt += 1;
    this.phase = 'idle';
    this.failures = 0;
    this.stopTimer();
    this.stopWatchingNetwork?.();
    this.stopWatchingNetwork = null;
    this.transport?.close();
    this.transport = null;
  }

  private async connect(): Promise<void> {
    this.attempt += 1;
    const { attempt } = this;
    this.phase = 'connecting';
    const manifest = await this.readManifest();
    if (attempt !== this.attempt) {
      return;
    }
    if (manifest === 'unanswered') {
      this.connectLater();
      return;
    }
    if (manifest === null) {
      return; // Every stream ended with `unknown-feed`, and the last one put the session to rest.
    }
    const token = await this.connectionToken();
    if (attempt !== this.attempt) {
      return;
    }
    if (token === null) {
      this.connectLater();
      return;
    }
    const transport = this.dependencies.transportFactory.connect({
      endpoint: manifest,
      token,
      onLost: () => {
        if (attempt === this.attempt) {
          this.connectLater();
        }
      },
    });
    this.transport = transport;
    const opened = await transport.opened;
    if (attempt !== this.attempt) {
      return;
    }
    if (!opened) {
      this.connectLater();
      return;
    }
    this.phase = 'open';
    this.failures = 0;
    this.watchPools();
    for (const stream of [...this.streams.values()]) {
      this.attach(stream, transport);
    }
  }

  /**
   * The token the connection is opened with: that of the first stream that
   * has one. The gate accepts any user of the site on a connection, and a
   * caller without a session where a feed admits one. `null` when the
   * session of every stream could not be read.
   */
  private async connectionToken(): Promise<string | null> {
    for (const stream of this.streams.values()) {
      const feed = stream.entry;
      if (feed === null) {
        continue; // Added since the manifest was read, which did not name it.
      }
      if (feed.mode === 'public') {
        return encodeFeedToken({ idToken: '', params: {} });
      }
      const caller = await this.dependencies.tokenSource.callerFor({ pools: feed.pools, maxAgeMs: ANY_TOKEN_AGE_MS });
      if (caller.isErr()) {
        continue;
      }
      const { idToken } = caller.unwrap();
      if (idToken === '' && feed.mode === 'required') {
        stream.end('unauthenticated');
        continue;
      }
      return encodeFeedToken({ idToken, params: {} });
    }
    return null;
  }

  /** The connection was lost, or an attempt to make one failed. */
  private connectLater(): void {
    this.attempt += 1;
    this.transport?.close();
    this.transport = null;
    this.phase = 'waiting';
    this.failures += 1;
    for (const stream of [...this.streams.values()]) {
      stream.interrupt();
    }
    if (this.phase === 'waiting' && this.streams.size > 0) {
      this.startTimer(feedRetryDelayMs(this.failures, this.dependencies.random), () => void this.connect());
    }
  }

  private retryNow(): void {
    if (this.phase === 'waiting') {
      this.stopTimer();
      void this.connect();
    }
  }

  /**
   * Reads the public manifest and tells every stream what it says of its
   * feed. Streams that ask at the same moment share one request.
   */
  private readManifest(): Promise<PublicFeedsManifest | null | 'unanswered'> {
    this.manifestRead ??= this.readManifestOnce().finally(() => {
      this.manifestRead = null;
    });
    return this.manifestRead;
  }

  private async readManifestOnce(): Promise<PublicFeedsManifest | null | 'unanswered'> {
    const reading = await this.dependencies.manifestReader.read();
    if (reading.isErr()) {
      return 'unanswered';
    }
    const { manifest, clockOffsetMs } = reading.unwrap();
    this.clockOffsetMs = clockOffsetMs;
    this.feeds = new Map((manifest?.feeds ?? []).map((feed) => [feed.name, feed]));
    for (const stream of [...this.streams.values()]) {
      const feed = this.feeds.get(stream.name);
      if (feed === undefined) {
        stream.end('unknown-feed');
      } else {
        stream.describe(feed);
      }
    }
    this.watchPools();
    return manifest;
  }

  /** Follows the sessions of the pools the page's streams accept, and of no other. */
  private watchPools(): void {
    const wanted = new Set([...this.streams.values()].flatMap(({ entry }) => (entry === null || entry.mode === 'public' ? [] : entry.pools)));
    for (const [pool, stop] of [...this.watchedPools]) {
      if (!wanted.has(pool)) {
        this.watchedPools.delete(pool);
        stop();
      }
    }
    for (const pool of wanted) {
      if (!this.watchedPools.has(pool)) {
        this.watchedPools.set(pool, this.dependencies.tokenSource.onChange(pool, () => this.checkUsers(pool)));
      }
    }
  }

  private checkUsers(pool: string): void {
    for (const stream of [...this.streams.values()]) {
      if (stream.entry?.pools.includes(pool)) {
        void stream.checkUser();
      }
    }
  }

  private startTimer(delayMs: number, run: () => void): void {
    this.stopTimer();
    this.cancelTimer = this.dependencies.clock.schedule(() => {
      this.cancelTimer = null;
      run();
    }, delayMs);
  }

  private stopTimer(): void {
    this.cancelTimer?.();
    this.cancelTimer = null;
  }
}
