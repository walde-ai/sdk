import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';

/** Who listens: the user's id and ID token, or two empty strings without a session. */
export interface FeedCaller {
  readonly userId: string;
  readonly idToken: string;
}

export interface FeedCallerRequest {
  /** The user pools the feed's rule accepts, in the order they are tried. */
  readonly pools: readonly string[];
  /** How long ago the token may have been issued before it is renewed. */
  readonly maxAgeMs: number;
}

/** The sessions of the page's user pools, as a feed uses them. */
export interface IFeedTokenSource {
  callerFor(request: FeedCallerRequest): Promise<Result<FeedCaller, WaldeError>>;
  /** Calls the listener when the session of one of the pools changes, until the answer is called. */
  onChange(pool: string, listener: () => void): () => void;
}
