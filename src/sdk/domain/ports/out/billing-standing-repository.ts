import type {
  AgentAvailability,
  BillingSettlementPayment,
  BillingSettlementPreview,
  BillingStanding,
} from '@/sdk/domain/entities/billing-standing';

/**
 * Port for the billing standing routes (spec
 * issues/2026-12-19-stripe-billing, spec-04), resolved server-side from the
 * caller's credential. A refusal rejects with a `WaldeBillingError`, as the
 * billing repository does.
 */
export interface BillingStandingRepository {
  standing(): Promise<BillingStanding>;
  settlePreview(): Promise<BillingSettlementPreview>;
  settlePay(input: { readonly dueEurcent: number }): Promise<BillingSettlementPayment>;
  agentAvailability(): Promise<AgentAvailability>;
}
