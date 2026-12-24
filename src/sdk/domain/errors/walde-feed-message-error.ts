import { WaldeUserError } from './walde-user-error';

/**
 * Why a publication was not sent: the parameters break the feed's schema or
 * the 1,024 bytes they may hold (`params-invalid`), the message breaks its
 * schema or is no JSON object (`message-invalid`), or it serializes to more
 * than 65,536 bytes (`message-too-large`).
 */
export type WaldeFeedMessageErrorReason = 'params-invalid' | 'message-invalid' | 'message-too-large';

/** Every reason, in the order the docs list them. */
export const WALDE_FEED_MESSAGE_ERROR_REASONS: readonly WaldeFeedMessageErrorReason[] = Object.freeze([
  'params-invalid',
  'message-invalid',
  'message-too-large',
]);

/**
 * A publication whose value breaks the feed's own rules. Nothing was sent.
 *
 * @example
 * ```typescript
 * throw new WaldeFeedMessageError('message-invalid', 'The feed "order-status" refused the message: status (Invalid option).', { feed: 'order-status' });
 * ```
 */
export class WaldeFeedMessageError extends WaldeUserError {
  public readonly reason: WaldeFeedMessageErrorReason;

  constructor(reason: WaldeFeedMessageErrorReason, message: string, details?: Record<string, unknown>) {
    super(message, { ...(details ?? {}), reason });
    this.reason = reason;
  }
}
