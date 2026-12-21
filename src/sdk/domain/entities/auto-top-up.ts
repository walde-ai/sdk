/**
 * The auto top-up entities (spec issues/2026-12-19-stripe-billing,
 * spec-03): what `admin.billing().autoTopUp()` reads and writes over
 * `GET` and `PUT /v1/billing/auto-top-up` of the `2026-12-19` contract.
 * Thresholds are micro-credits, the amount whole credits, money in euro
 * cents including VAT, and instants ISO-8601 strings, as on the wire.
 */

/** The stored settings; `monthlyLimitEurcent` is `0` while the tenant never set a limit. */
export interface AutoTopUpSettings {
  readonly thresholdMicroCredits: number;
  readonly amountCredits: number;
  readonly monthlyLimitEurcent: number;
}

/** Why a top-up was declined. */
export type AutoTopUpFailureReason = 'expired-card' | 'insufficient-funds' | 'declined';

/** Where auto top-up stands, discriminated by `status`. */
export type AutoTopUpState =
  | { readonly status: 'off' }
  | { readonly status: 'on' }
  | { readonly status: 'failed'; readonly reason: AutoTopUpFailureReason; readonly totalEurcent: number; readonly failedAt: string }
  | { readonly status: 'waiting'; readonly totalEurcent: number; readonly clientSecret: string; readonly paymentMethod: string }
  | { readonly status: 'capped'; readonly pausedUntil: string };

/** The answer of both reads: the settings, the minimum threshold the API enforces, and the state. */
export interface AutoTopUp {
  readonly settings: AutoTopUpSettings;
  readonly minimumThresholdMicroCredits: number;
  readonly state: AutoTopUpState;
}

/** The body of `autoTopUp().set(input)`: every field is required and validated with the toggle on or off. */
export interface AutoTopUpSettingsInput extends AutoTopUpSettings {
  readonly enabled: boolean;
}
