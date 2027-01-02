import { WaldeUserError } from './walde-user-error';

/** Every reason, in the order of the platform's list. */
export const WALDE_STRIPE_ERROR_REASONS = Object.freeze([
  'key-invalid',
  'key-mode-mismatch',
  'key-organization',
  'key-permission',
  'key-other-account',
  'webhook-limit',
  'account-taken',
  'live-mismatch',
  'not-active',
  'unavailable',
  // From here on, answered to the code of a task alone.
  'no-account',
  'rate-limited',
] as const);

/** Why a request on Stripe accounts was refused: the platform's `stripe/<reason>` codes without their prefix. */
export type WaldeStripeErrorReason = (typeof WALDE_STRIPE_ERROR_REASONS)[number];

/** Whether a string is one of {@link WALDE_STRIPE_ERROR_REASONS}. */
export function isWaldeStripeErrorReason(value: string): value is WaldeStripeErrorReason {
  return (WALDE_STRIPE_ERROR_REASONS as readonly string[]).includes(value);
}

/**
 * A request on the tenant's Stripe accounts that the platform or Stripe
 * refused: the administration of the accounts, or `this.cloud().stripeAccount()`.
 * `reason` names the rule; the message is the sentence the platform wrote
 * after the code. Neither holds a key. A request of Stripe's client in a task
 * throws Stripe's own errors instead.
 *
 * @example
 * ```typescript
 * const used = await admin.project({ id }).stage({ name: 'prod' }).stripe().use({ connectionId, live: false }).resolve();
 * if (used.isErr() && used.unwrapErr() instanceof WaldeStripeError) {
 *   console.log(used.unwrapErr().reason); // 'live-mismatch'
 * }
 * ```
 */
export class WaldeStripeError extends WaldeUserError {
  constructor(public readonly reason: WaldeStripeErrorReason, message: string, details?: Record<string, unknown>) {
    super(message, { ...(details ?? {}), reason });
    this.name = 'WaldeStripeError';
  }
}
