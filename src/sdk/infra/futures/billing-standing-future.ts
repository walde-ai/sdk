import type { BillingStanding } from '@/sdk/domain/entities/billing-standing';
import type { BillingStandingRepository } from '@/sdk/domain/ports/out/billing-standing-repository';

import { BillingOperationFuture } from './billing-operation-future';

export interface BillingStandingFutureParams {
  readonly billingStandingRepo: BillingStandingRepository;
}

/**
 * `admin.billing().standing()` (spec issues/2026-12-19-stripe-billing,
 * spec-04): the stage, the deadlines, and what is overdue
 * (`GET /v1/billing/standing`). Never mediated, because the state is live.
 */
export class BillingStandingFuture extends BillingOperationFuture<BillingStanding> {
  constructor(params: BillingStandingFutureParams) {
    super(() => params.billingStandingRepo.standing());
  }
}
