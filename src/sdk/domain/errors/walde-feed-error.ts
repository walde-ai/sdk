import { WaldeUserError } from './walde-user-error';

/**
 * Why a subscription ended by itself: the site publishes no feed of the name
 * (`unknown-feed`), the feed requires a signed-in user and there is none
 * (`unauthenticated`), the feed's rule or its `authorize` refused this user
 * or these parameters (`refused`), or the page already listens to as many
 * streams as it may (`too-many-subscriptions`).
 */
export type WaldeFeedErrorReason = 'unknown-feed' | 'unauthenticated' | 'refused' | 'too-many-subscriptions';

/** Every reason, in the order the docs list them. */
export const WALDE_FEED_ERROR_REASONS: readonly WaldeFeedErrorReason[] = Object.freeze([
  'unknown-feed',
  'unauthenticated',
  'refused',
  'too-many-subscriptions',
]);

/**
 * The end of a subscription no retry can restore, which `onError` receives.
 * The details carry the feed.
 *
 * @example
 * ```typescript
 * new WaldeFeedError('refused', 'The feed "order-status" refused this subscription.', { feed: 'order-status' });
 * ```
 */
export class WaldeFeedError extends WaldeUserError {
  public readonly reason: WaldeFeedErrorReason;

  constructor(reason: WaldeFeedErrorReason, message: string, details?: Record<string, unknown>) {
    super(message, { ...(details ?? {}), reason });
    this.reason = reason;
  }
}
