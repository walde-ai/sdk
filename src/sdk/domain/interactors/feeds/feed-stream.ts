import { feedChannelPath, feedGenerationAt, type FeedParams } from '@/sdk/domain/entities/feed-address';
import { parseFeedEnvelope } from '@/sdk/domain/entities/feed-envelope';
import type { PublicFeed } from '@/sdk/domain/entities/feed-manifest';
import type { FeedListeners, WaldeFeedMessageInfo, WaldeFeedState } from '@/sdk/domain/entities/feed-subscription';
import { encodeFeedToken } from '@/sdk/domain/entities/feed-token';
import { WaldeFeedError, type WaldeFeedErrorReason } from '@/sdk/domain/errors/walde-feed-error';
import type { IClock } from '@/sdk/domain/ports/out/clock';
import type { FeedTransportSubscription, IFeedTransport } from '@/sdk/domain/ports/out/feed-transport';
import type { FeedCaller, IFeedTokenSource } from '@/sdk/domain/ports/out/feed-token-source';
import { ANY_TOKEN_AGE_MS } from '@/sdk/domain/ports/out/user-pool-session';
import type { FeedRenewalSchedule } from './feed-renewal-schedule';
import { feedRetryDelayMs } from './feed-retry-delay';

/** How many ids of the last messages a stream remembers, to drop a repeated delivery. */
const REMEMBERED_IDS = 256;
/** A renewal takes a token issued in the last five minutes, so a lost group is noticed. */
const RENEWAL_TOKEN_AGE_MS = 5 * 60_000;
/** After a refusal the token is renewed whatever its age. */
const NEW_TOKEN_AGE_MS = 0;

const MESSAGES: Readonly<Record<WaldeFeedErrorReason, (feed: string) => string>> = Object.freeze({
  'unknown-feed': (feed) => `The site publishes no feed named "${feed}".`,
  unauthenticated: (feed) => `The feed "${feed}" requires a signed-in user.`,
  refused: (feed) => `The feed "${feed}" refused this user or these parameters.`,
  'too-many-subscriptions': (feed) => `The page listens to too many streams to add the feed "${feed}".`,
});

export function feedErrorOf(reason: WaldeFeedErrorReason, feed: string): WaldeFeedError {
  return new WaldeFeedError(reason, MESSAGES[reason](feed), { feed });
}

/** One page listener of a stream, with what else the page attached to it. */
export interface FeedStreamSubscriber {
  readonly onMessage: (message: Readonly<Record<string, unknown>>, info: WaldeFeedMessageInfo) => void;
  readonly listeners: FeedListeners;
}

/** An open connection, and the clock of the site it leads to. */
export interface FeedLink {
  readonly transport: IFeedTransport;
  readonly siteNowMs: () => number;
}

export interface FeedStreamDependencies {
  readonly clock: IClock;
  readonly random: () => number;
  readonly schedule: FeedRenewalSchedule;
  readonly tokenSource: IFeedTokenSource;
  /** Where the error of a page's listener goes, so that it stops nobody else. */
  readonly reportError: (error: unknown) => void;
  /** Reads the public manifest again, which calls `describe` or `end`; `false` when the site did not answer. */
  readonly readManifestAgain: () => Promise<boolean>;
  /** Called once, when nobody listens to the stream any more. */
  readonly onEnded: () => void;
}

interface HeldSubscription {
  readonly generation: number;
  readonly subscription: FeedTransportSubscription;
}

interface Listening {
  readonly subscriber: FeedStreamSubscriber;
  /** False until the call that subscribed returned: a listener is never called before that. */
  started: boolean;
  /** Whether it was told to load its data once, so that the next time is a gap. */
  synced: boolean;
  /** False once the page unsubscribed. */
  active: boolean;
}

/**
 * One feed with one set of parameters, shared by every listener of the page.
 * It keeps a subscription to the generation in force on the connection it is
 * given, moves to the next generation before that one ends, and tells the
 * listeners what happened.
 */
export class FeedStream {
  private readonly listening = new Set<Listening>();
  private readonly timers = new Map<string, () => void>();
  private readonly recentIds = new Set<string>();
  private state: WaldeFeedState = 'connecting';
  private feed: PublicFeed | null = null;
  private link: FeedLink | null = null;
  /** The subscription of the generation in force, and those of generations that are over but may still deliver. */
  private current: HeldSubscription | null = null;
  private readonly leaving = new Set<FeedTransportSubscription>();
  private asking: FeedTransportSubscription | null = null;
  /** The user of the newest subscription, or `null` before there is one. */
  private userId: string | null = null;
  private failures = 0;
  private refused = false;
  private ended = false;
  /** Grows with each attempt to listen, so that the answer to an older one is dropped. */
  private attempt = 0;

  constructor(
    readonly name: string,
    private readonly params: FeedParams,
    private readonly dependencies: FeedStreamDependencies,
  ) {}

  /** What the manifest says of the feed, or `null` before it was read. */
  get entry(): PublicFeed | null {
    return this.feed;
  }

  describe(feed: PublicFeed): void {
    this.feed = feed;
  }

  /** Adds a listener, which hears the state, and a first `onSync` when messages already arrive, after the caller returned. */
  add(subscriber: FeedStreamSubscriber): () => void {
    const entry: Listening = { subscriber, started: false, synced: false, active: true };
    this.listening.add(entry);
    queueMicrotask((): void => {
      if (!this.listening.has(entry)) {
        return;
      }
      entry.started = true;
      this.tell(entry, ({ listeners }) => listeners.onState?.(this.state));
      if (this.state === 'connected') {
        this.sync(entry);
      }
    });
    return (): void => {
      entry.active = false;
      if (this.listening.delete(entry) && this.listening.size === 0) {
        this.finish();
      }
    };
  }

  /** Starts to listen on a connection that was just accepted. */
  attach(link: FeedLink): void {
    this.link = link;
    this.failures = 0;
    this.refused = false;
    void this.listen(ANY_TOKEN_AGE_MS);
  }

  /** The connection, or the attempt to make one, failed. */
  interrupt(): void {
    this.link = null;
    this.forgetSubscriptions();
    this.setState('reconnecting');
  }

  /** The session of a user pool changed. The stream starts again only when its user did. */
  async checkUser(): Promise<void> {
    const { feed, link } = this;
    if (feed === null || link === null || feed.mode === 'public') {
      return;
    }
    const caller = await this.dependencies.tokenSource.callerFor({ pools: feed.pools, maxAgeMs: ANY_TOKEN_AGE_MS });
    if (this.ended || this.link !== link || caller.isErr() || caller.unwrap().userId === this.userId) {
      return;
    }
    if (feed.mode === 'required' && caller.unwrap().userId === '') {
      this.end('unauthenticated');
      return;
    }
    this.forgetSubscriptions();
    if (this.state === 'connected') {
      this.setState('reconnecting');
    }
    this.failures = 0;
    this.refused = false;
    await this.listen(ANY_TOKEN_AGE_MS);
  }

  /** Ends the stream for every listener. */
  end(reason: WaldeFeedErrorReason): void {
    if (this.ended) {
      return;
    }
    const listeners = [...this.listening];
    this.state = 'disconnected';
    this.finish();
    for (const entry of listeners) {
      this.tell(entry, ({ listeners: attached }) => attached.onState?.('disconnected'));
      this.tell(entry, ({ listeners: attached }) => attached.onError?.(feedErrorOf(reason, this.name)));
    }
  }

  private finish(): void {
    this.ended = true;
    this.listening.clear();
    this.forgetSubscriptions();
    this.link = null;
    this.dependencies.onEnded();
  }

  /**
   * Subscribes to the generation in force, or to the next one when the
   * stream already listens to that. Whatever is not accepted is tried again,
   * except a second refusal in a row.
   */
  private async listen(maxAgeMs: number): Promise<void> {
    this.attempt += 1;
    const { attempt, link } = this;
    if (link === null) {
      return;
    }
    if (this.feed === null) {
      // The manifest did not name the feed when the page connected; it may have been deployed since.
      const read = await this.dependencies.readManifestAgain();
      if (attempt !== this.attempt) {
        return;
      }
      if (!read) {
        this.listenLater(maxAgeMs);
        return;
      }
    }
    const { feed } = this;
    if (feed === null) {
      return;
    }
    const caller = await this.callerOf(feed, maxAgeMs);
    if (attempt !== this.attempt) {
      return;
    }
    if (caller === null) {
      this.listenLater(maxAgeMs);
      return;
    }
    if (feed.mode === 'required' && caller.userId === '') {
      this.end('unauthenticated');
      return;
    }
    if (this.current !== null && caller.userId !== this.userId) {
      // The user changed between two generations: nothing of the old one is kept.
      this.forgetSubscriptions();
      this.setState('reconnecting');
      await this.listen(maxAgeMs);
      return;
    }
    this.userId = caller.userId;
    const inForce = feedGenerationAt(link.siteNowMs());
    const { current } = this;
    if (current !== null && current.generation >= inForce && !this.dependencies.schedule.isOpen(current.generation + 1, link.siteNowMs())) {
      // The clock was corrected since the renewal was planned, and the gate would refuse it now.
      this.refused = false;
      this.planRenewal(current, link);
      return;
    }
    const generation = current !== null && current.generation >= inForce ? current.generation + 1 : inForce;
    const subscription = link.transport.subscribe({
      path: feedChannelPath({ feed: this.name, generation, params: this.params }),
      token: encodeFeedToken({ idToken: caller.idToken, params: this.params }),
      onEvent: (text) => this.receive(text),
    });
    this.asking = subscription;
    const answer = await subscription.answer;
    if (attempt !== this.attempt) {
      return;
    }
    this.asking = null;
    if (answer === 'accepted') {
      this.accept({ generation, subscription }, link);
    } else if (answer === 'refused') {
      await this.askOnceMore(attempt);
    } else {
      this.listenLater(maxAgeMs);
    }
  }

  private async callerOf(feed: PublicFeed, maxAgeMs: number): Promise<FeedCaller | null> {
    if (feed.mode === 'public') {
      return { userId: '', idToken: '' };
    }
    const caller = await this.dependencies.tokenSource.callerFor({ pools: feed.pools, maxAgeMs });
    return caller.isErr() ? null : caller.unwrap();
  }

  private accept(held: HeldSubscription, link: FeedLink): void {
    if (this.current !== null && this.dependencies.schedule.endDelayMs(this.current.generation, link.siteNowMs()) === 0) {
      this.outlive(this.current, link);
    }
    if (this.current !== null) {
      this.leave(this.current, link);
    }
    this.current = held;
    this.failures = 0;
    this.refused = false;
    this.planRenewal(held, link);
    if (this.state !== 'connected') {
      this.setState('connected');
      this.tellAll((entry) => this.sync(entry));
    }
  }

  private planRenewal(held: HeldSubscription, link: FeedLink): void {
    const { schedule } = this.dependencies;
    const now = link.siteNowMs();
    this.startTimer('renewal', schedule.renewalDelayMs(held.generation, now), () => void this.listen(RENEWAL_TOKEN_AGE_MS));
    this.startTimer('end', schedule.endDelayMs(held.generation, now), () => this.outlive(held, link));
  }

  /** The generation ended before the stream was accepted for the next one, so a message may be missed from now on. */
  private outlive(held: HeldSubscription, link: FeedLink): void {
    if (this.current !== held) {
      return;
    }
    this.current = null;
    this.leave(held, link);
    this.setState('reconnecting');
  }

  /** Keeps a subscription to a generation that is over, or about to be, until its last messages arrived. */
  private leave(held: HeldSubscription, link: FeedLink): void {
    this.leaving.add(held.subscription);
    this.startTimer(`removal-${held.generation}`, this.dependencies.schedule.removalDelayMs(held.generation, link.siteNowMs()), () => {
      this.leaving.delete(held.subscription);
      held.subscription.cancel();
    });
  }

  /**
   * AppSync answers a gate that took too long as it answers a refusal, and a
   * wrong clock or an old token is refused too. One refusal therefore reads
   * the manifest and the token again; the second is final.
   */
  private async askOnceMore(attempt: number): Promise<void> {
    if (this.refused) {
      this.end('refused');
      return;
    }
    this.refused = true;
    const read = await this.dependencies.readManifestAgain();
    if (attempt !== this.attempt) {
      return;
    }
    if (read) {
      await this.listen(NEW_TOKEN_AGE_MS);
    } else {
      this.listenLater(NEW_TOKEN_AGE_MS);
    }
  }

  private listenLater(maxAgeMs: number): void {
    this.failures += 1;
    if (this.current === null) {
      this.setState('reconnecting');
    }
    this.startTimer('renewal', feedRetryDelayMs(this.failures, this.dependencies.random), () => void this.listen(maxAgeMs));
  }

  private startTimer(name: string, delayMs: number, run: () => void): void {
    this.timers.get(name)?.();
    this.timers.set(name, this.dependencies.clock.schedule(() => {
      this.timers.delete(name);
      run();
    }, delayMs));
  }

  /** Drops everything held on the connection, and with it the answers still awaited. */
  private forgetSubscriptions(): void {
    this.attempt += 1;
    for (const cancelTimer of this.timers.values()) {
      cancelTimer();
    }
    this.timers.clear();
    const held = [this.asking, this.current?.subscription ?? null, ...this.leaving];
    this.asking = null;
    this.current = null;
    this.leaving.clear();
    for (const subscription of held) {
      subscription?.cancel();
    }
  }

  private receive(text: string): void {
    const envelope = parseFeedEnvelope(text);
    if (this.ended || envelope === null || this.recentIds.has(envelope.id)) {
      return;
    }
    this.recentIds.add(envelope.id);
    if (this.recentIds.size > REMEMBERED_IDS) {
      const [oldest] = this.recentIds;
      this.recentIds.delete(oldest);
    }
    const info: WaldeFeedMessageInfo = { id: envelope.id, publishedAt: envelope.publishedAt };
    this.tellAll((entry) => this.tell(entry, ({ onMessage }) => onMessage(envelope.message, info)));
  }

  private setState(state: WaldeFeedState): void {
    if (this.ended || this.state === state) {
      return;
    }
    this.state = state;
    this.tellAll((entry) => this.tell(entry, ({ listeners }) => listeners.onState?.(state)));
  }

  private sync(entry: Listening): void {
    const reason = entry.synced ? 'gap' : 'first';
    entry.synced = true;
    this.tell(entry, ({ listeners }) => listeners.onSync?.({ reason }));
  }

  private tellAll(tellOne: (entry: Listening) => void): void {
    for (const entry of [...this.listening]) {
      if (entry.started) {
        tellOne(entry);
      }
    }
  }

  private tell(entry: Listening, call: (subscriber: FeedStreamSubscriber) => void): void {
    if (!entry.active) {
      return;
    }
    try {
      call(entry.subscriber);
    } catch (error) {
      this.dependencies.reportError(error);
    }
  }
}
