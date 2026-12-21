import { WaldeUserError } from './walde-user-error';

/**
 * Why a billing request was refused (spec issues/2026-12-19-stripe-billing):
 * the `billing/<reason>` codes of the customer billing routes without their
 * prefix, spec-01's billing details codes, and `forbidden` for a caller that
 * lacks `home.billing.read` or `home.billing.manage` (only account owners
 * manage billing). Spec-03 adds the four `auto-top-up-*` reasons; spec-04
 * adds `nothing-overdue`, `due-changed` (with `dueEurcent` in its details),
 * `settle-in-progress`, and `account-closing`.
 */
export type WaldeBillingErrorReason =
  | 'invalid-request'
  | 'invalid-details'
  | 'consumer-country-unsupported'
  | 'tax-id-required'
  | 'tax-id-not-accepted'
  | 'tax-id-invalid'
  | 'tax-id-unverified'
  | 'address-invalid'
  | 'quantity'
  | 'terms-required'
  | 'card-declined'
  | 'forbidden'
  | 'invoice-not-found'
  | 'no-plan'
  | 'details-missing'
  | 'card-required'
  | 'plan-exists'
  | 'plan-managed'
  | 'same-plan'
  | 'upgrade-unavailable'
  | 'cancellation-scheduled'
  | 'nothing-scheduled'
  | 'total-changed'
  | 'payment-settled'
  | 'concurrent-update'
  | 'not-configured'
  | 'auto-top-up-invalid'
  | 'auto-top-up-threshold'
  | 'auto-top-up-amount'
  | 'auto-top-up-limit'
  | 'nothing-overdue'
  | 'due-changed'
  | 'settle-in-progress'
  | 'account-closing';

/** Every reason, in the order of the spec's error table, spec-01's details codes after the codes they sit beside. */
export const WALDE_BILLING_ERROR_REASONS: readonly WaldeBillingErrorReason[] = Object.freeze([
  'invalid-request',
  'invalid-details',
  'consumer-country-unsupported',
  'tax-id-required',
  'tax-id-not-accepted',
  'tax-id-invalid',
  'tax-id-unverified',
  'address-invalid',
  'quantity',
  'terms-required',
  'card-declined',
  'forbidden',
  'invoice-not-found',
  'no-plan',
  'details-missing',
  'card-required',
  'plan-exists',
  'plan-managed',
  'same-plan',
  'upgrade-unavailable',
  'cancellation-scheduled',
  'nothing-scheduled',
  'total-changed',
  'payment-settled',
  'concurrent-update',
  'not-configured',
  'auto-top-up-invalid',
  'auto-top-up-threshold',
  'auto-top-up-amount',
  'auto-top-up-limit',
  'nothing-overdue',
  'due-changed',
  'settle-in-progress',
  'account-closing',
]);

/** Whether a string is one of {@link WALDE_BILLING_ERROR_REASONS}. */
export function isWaldeBillingErrorReason(value: string): value is WaldeBillingErrorReason {
  return (WALDE_BILLING_ERROR_REASONS as readonly string[]).includes(value);
}

/**
 * A billing request the platform refused. `reason` names the rule; the
 * message is the sentence the platform wrote after the code, the one the
 * hub and the CLI print (`Card declined: insufficient funds. Nothing was
 * charged.`).
 *
 * @example
 * ```typescript
 * const bought = await admin.billing().credits().buy({ ... }).resolve();
 * if (bought.isErr() && bought.unwrapErr() instanceof WaldeBillingError) {
 *   console.log(bought.unwrapErr().reason); // 'card-declined'
 * }
 * ```
 */
export class WaldeBillingError extends WaldeUserError {
  public readonly reason: WaldeBillingErrorReason;

  constructor(reason: WaldeBillingErrorReason, message: string, details?: Record<string, unknown>) {
    super(message, { ...(details ?? {}), reason });
    this.name = 'WaldeBillingError';
    this.reason = reason;
  }
}
