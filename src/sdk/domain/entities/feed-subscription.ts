import type { WaldeFeedError } from '@/sdk/domain/errors/walde-feed-error';

/**
 * Where a subscription stands: `connecting` until its first messages can
 * arrive, `connected` while they do, `reconnecting` while the SDK restores
 * an interrupted one, and `disconnected` once it ended by itself.
 */
export type WaldeFeedState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

/**
 * Why a page is asked to load its data: messages start to arrive (`first`),
 * or arrive again after an interruption in which some may have been missed
 * (`gap`).
 */
export interface WaldeFeedSync {
  readonly reason: 'first' | 'gap';
}

/** The identity of a message a listener receives beside it. */
export interface WaldeFeedMessageInfo {
  /** The UUID the publisher got as its receipt. */
  readonly id: string;
  /** ISO 8601 in UTC with milliseconds. */
  readonly publishedAt: string;
}

/** A running subscription. */
export interface WaldeFeedSubscription {
  /** Stop listening. No listener is called afterwards, and calling it again does nothing. */
  unsubscribe(): void;
}

/** What a page may attach to a subscription. Each is `null` when the page attached none. */
export interface FeedListeners {
  readonly onSync: ((sync: WaldeFeedSync) => void) | null;
  readonly onState: ((state: WaldeFeedState) => void) | null;
  readonly onError: ((error: WaldeFeedError) => void) | null;
}
