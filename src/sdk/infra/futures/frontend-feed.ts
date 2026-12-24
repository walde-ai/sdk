import type { FeedParams } from '@/sdk/domain/entities/feed-address';
import type { FeedListeners, WaldeFeedMessageInfo, WaldeFeedState, WaldeFeedSubscription, WaldeFeedSync } from '@/sdk/domain/entities/feed-subscription';
import type { WaldeFeedError } from '@/sdk/domain/errors/walde-feed-error';
import type { FeedSession } from '@/sdk/domain/interactors/feeds/feed-session';

/** The feed and the stream a `FrontendFeed` stands for, and what is attached to it. */
export interface FrontendFeedParams {
  readonly feed: string;
  readonly params: FeedParams;
  readonly listeners: FeedListeners;
}

/**
 * One stream of a feed, as `walde.feed('<name>', params)` answers it. It
 * makes no request until `subscribe`. `onSync`, `onState` and `onError` each
 * answer a new feed with that listener; calling one twice keeps the last.
 */
export class FrontendFeed<TMessage> {
  constructor(
    private readonly session: () => FeedSession,
    private readonly stream: FrontendFeedParams,
  ) {}

  /**
   * Called when messages start to arrive, and again each time they resume
   * after an interruption in which some may have been missed. Load the
   * page's data here: a message is never sent again.
   */
  onSync(listener: (sync: WaldeFeedSync) => void): FrontendFeed<TMessage> {
    return this.with({ onSync: listener });
  }

  /** Called at each change of the subscription's state. */
  onState(listener: (state: WaldeFeedState) => void): FrontendFeed<TMessage> {
    return this.with({ onState: listener });
  }

  /** Called at most once, when the subscription ends by itself. */
  onError(listener: (error: WaldeFeedError) => void): FrontendFeed<TMessage> {
    return this.with({ onError: listener });
  }

  /**
   * Start to listen, and return at once. The listener is called for each
   * message, once per id, possibly out of order.
   */
  subscribe(listener: (message: TMessage, info: WaldeFeedMessageInfo) => void): WaldeFeedSubscription {
    return this.session().subscribe({
      ...this.stream,
      // The publisher parsed the message with the feed's schema, which is where `TMessage` comes from.
      onMessage: (message, info) => listener(message as TMessage, info),
    });
  }

  private with(listener: Partial<FeedListeners>): FrontendFeed<TMessage> {
    return new FrontendFeed<TMessage>(this.session, { ...this.stream, listeners: { ...this.stream.listeners, ...listener } });
  }
}
