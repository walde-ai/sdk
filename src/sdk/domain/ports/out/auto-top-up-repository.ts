import type { AutoTopUp, AutoTopUpSettingsInput } from '@/sdk/domain/entities/auto-top-up';

/**
 * Port for the auto top-up routes (spec issues/2026-12-19-stripe-billing,
 * spec-03), resolved server-side from the caller's credential. A refusal
 * rejects with a `WaldeBillingError`, as the billing repository does.
 */
export interface AutoTopUpRepository {
  get(): Promise<AutoTopUp>;
  set(input: AutoTopUpSettingsInput): Promise<AutoTopUp>;
}
