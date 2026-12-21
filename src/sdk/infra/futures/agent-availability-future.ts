import type { AgentAvailability } from '@/sdk/domain/entities/billing-standing';
import type { BillingStandingRepository } from '@/sdk/domain/ports/out/billing-standing-repository';

import { BillingOperationFuture } from './billing-operation-future';

/**
 * `admin.agentAvailability()` (spec issues/2026-12-19-stripe-billing,
 * spec-04): whether agents can run for the caller's tenant
 * (`GET /v1/agents/availability`), for every tenant user.
 */
export class AgentAvailabilityFuture extends BillingOperationFuture<AgentAvailability> {
  constructor(params: { readonly billingStandingRepo: BillingStandingRepository }) {
    super(() => params.billingStandingRepo.agentAvailability());
  }
}
