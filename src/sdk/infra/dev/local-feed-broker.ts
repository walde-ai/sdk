import { ok } from '@/std';
import { canonicalFeedParams, feedChannelPath, feedGenerationAt, type FeedParams } from '@/sdk/domain/entities/feed-address';
import type { FeedEnvelope } from '@/sdk/domain/entities/feed-envelope';
import type { FeedPublication, IFeedPublisher, IFeedPublisherFactory } from '@/sdk/domain/ports/out/feed-publisher';

/** Receives the messages of one stream during one generation. */
export type LocalStreamListener = (envelope: FeedEnvelope) => void;
/** Receives the messages of a feed in every generation, with the parameters of their stream. */
export type LocalFeedListener = (params: FeedParams, envelope: FeedEnvelope) => void;

/** A listener of a whole feed, or of the one stream whose canonical parameters it names. */
interface FeedWatch {
  readonly params: string | null;
  readonly listener: LocalFeedListener;
}

export interface LocalFeedBrokerDependencies {
  readonly nowMs: () => number;
  readonly log: (line: string) => void;
}

function add<TListener>(listeners: Map<string, Set<TListener>>, key: string, listener: TListener): () => void {
  const held = listeners.get(key) ?? new Set<TListener>();
  held.add(listener);
  listeners.set(key, held);
  return (): void => {
    held.delete(listener);
    if (held.size === 0 && listeners.get(key) === held) {
      listeners.delete(key);
    }
  };
}

/**
 * Carries the feeds of `walde dev` in memory, in the place of the site's
 * Event API: a message goes to the listeners of its stream's path in the
 * generation in force, and nowhere later. It is installed as the feed
 * publisher before any task loads.
 */
export class LocalFeedBroker implements IFeedPublisherFactory {
  private readonly streams = new Map<string, Set<LocalStreamListener>>();
  private readonly feeds = new Map<string, Set<FeedWatch>>();

  constructor(private readonly dependencies: LocalFeedBrokerDependencies) {}

  publisher(): IFeedPublisher {
    return {
      publish: async (publication) => {
        this.deliver(publication);
        return ok(undefined);
      },
    };
  }

  /** Hands a message to whoever listens now, logs it, and answers to how many it went. */
  deliver(publication: FeedPublication): number {
    const { feed, params, envelope } = publication;
    const path = feedChannelPath({ feed, params, generation: feedGenerationAt(this.dependencies.nowMs()) });
    const streams = [...(this.streams.get(path) ?? [])];
    const stream = canonicalFeedParams(params);
    const feeds = [...(this.feeds.get(feed) ?? [])].filter((watch): boolean => watch.params === null || watch.params === stream);
    const count = streams.length + feeds.length;
    this.dependencies.log(`[feed] ${feed} published ${envelope.id} to ${count} ${count === 1 ? 'subscription' : 'subscriptions'}`);
    for (const listener of streams) {
      listener(envelope);
    }
    for (const { listener } of feeds) {
      listener(params, envelope);
    }
    return count;
  }

  /** Listens to one path until the answer is called. */
  listenToPath(path: string, listener: LocalStreamListener): () => void {
    return add(this.streams, path, listener);
  }

  /** Listens to a feed until the answer is called: to every stream, or to the one `params` names. */
  listenToFeed(feed: string, params: FeedParams | null, listener: LocalFeedListener): () => void {
    return add(this.feeds, feed, { params: params === null ? null : canonicalFeedParams(params), listener });
  }
}
