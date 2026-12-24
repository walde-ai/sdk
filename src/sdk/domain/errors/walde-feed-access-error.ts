import { WaldeUserError } from './walde-user-error';

/**
 * A publication to a feed the running handler holds no grant for, raised
 * before any request leaves the process. The details are `handler`, `feed`,
 * `feedClass`, `capability` and `grantedCapabilities`.
 *
 * @example
 * ```typescript
 * throw new WaldeFeedAccessError(
 *   'The Cloud API handler ShipOrder does not grant publish on the feed "order-status". Add OrderStatus.grant().publish() to its readonly permissions.',
 *   { handler: 'ShipOrder', feed: 'order-status', feedClass: 'OrderStatus', capability: 'publish', grantedCapabilities: [] },
 * );
 * ```
 */
export class WaldeFeedAccessError extends WaldeUserError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, details);
  }
}
