import { WaldeUserError } from './walde-user-error';

/**
 * An operation on the Stripe account of the stage that no grant of the task
 * covers. The SDK answers it before any request, and the platform does when
 * the last push of the task had no grant. The details are `handler` and
 * `operation`. A request of Stripe's client throws Stripe's own
 * `StripePermissionError` instead.
 *
 * @example
 * ```typescript
 * throw new WaldeStripeAccessError(
 *   'The handler ShowPayment does not grant read on Stripe. Add WaldeStripe.grant().read() to its readonly permissions.',
 *   { handler: 'ShowPayment', operation: 'stripeAccount().get' },
 * );
 * ```
 */
export class WaldeStripeAccessError extends WaldeUserError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, details);
    this.name = 'WaldeStripeAccessError';
  }
}
