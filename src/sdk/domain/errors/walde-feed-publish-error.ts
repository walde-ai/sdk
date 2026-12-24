import { WaldeSystemError } from './walde-system-error';

/**
 * Why the transport did not accept a message: it was over its rate
 * (`throttled`), it could not be reached or did not serve the feed yet
 * (`unavailable`), or it refused the message (`refused`).
 */
export type WaldeFeedPublishErrorReason = 'throttled' | 'unavailable' | 'refused';

/** Every reason, in the order the docs list them. */
export const WALDE_FEED_PUBLISH_ERROR_REASONS: readonly WaldeFeedPublishErrorReason[] = Object.freeze([
  'throttled',
  'unavailable',
  'refused',
]);

/**
 * A valid message the transport did not accept. The details carry the feed
 * and the message's id.
 *
 * @example
 * ```typescript
 * throw new WaldeFeedPublishError('throttled', 'The message to the feed "order-status" was not accepted: HTTP 429.', undefined, { feed: 'order-status' });
 * ```
 */
export class WaldeFeedPublishError extends WaldeSystemError {
  public readonly reason: WaldeFeedPublishErrorReason;

  constructor(reason: WaldeFeedPublishErrorReason, message: string, cause: Error | undefined, details?: Record<string, unknown>) {
    super(message, cause, { ...(details ?? {}), reason });
    this.reason = reason;
  }
}
