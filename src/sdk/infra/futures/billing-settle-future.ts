import { Future, Result } from '@/std';

import type { BillingSettlementPayInput, BillingSettlementPayment, BillingSettlementPreview } from '@/sdk/domain/entities/billing-standing';
import { WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import type { BillingStandingRepository } from '@/sdk/domain/ports/out/billing-standing-repository';

import { BillingOperationFuture } from './billing-operation-future';

export interface BillingSettleFutureParams {
  readonly billingStandingRepo: BillingStandingRepository;
}

/** `settle().preview()`: the Stripe Tax figures of paying what is overdue now. */
export class BillingSettlePreviewFuture extends BillingOperationFuture<BillingSettlementPreview> {
  constructor(params: BillingSettleFutureParams) {
    super(() => params.billingStandingRepo.settlePreview());
  }
}

/** `settle().pay({ dueEurcent })`: charges the default card the due the preview quoted. */
export class BillingSettlePayFuture extends BillingOperationFuture<BillingSettlementPayment> {
  constructor(params: BillingSettleFutureParams & { readonly input: BillingSettlementPayInput }) {
    const dueEurcent = params.input?.dueEurcent;
    if (typeof dueEurcent !== 'number' || !Number.isSafeInteger(dueEurcent) || dueEurcent <= 0) {
      throw new WaldeValidationError('dueEurcent must be a positive integer of euro cents.', { dueEurcent });
    }
    super(() => params.billingStandingRepo.settlePay({ dueEurcent }));
  }
}

/**
 * `admin.billing().settle()` (spec issues/2026-12-19-stripe-billing,
 * spec-04): navigation to the overdue settlement, `preview()` then
 * `pay({ dueEurcent })` (`POST /v1/billing/settle`).
 */
export class BillingSettleFuture extends Future<never, never> {
  constructor(private readonly params: BillingSettleFutureParams) {
    super({ parent: undefined as never });
  }

  preview(): BillingSettlePreviewFuture {
    return new BillingSettlePreviewFuture(this.params);
  }

  pay(input: BillingSettlementPayInput): BillingSettlePayFuture {
    return new BillingSettlePayFuture({ ...this.params, input });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('BillingSettleFuture is a navigation future and cannot be resolved directly. Call .preview() or .pay(input).');
  }
}
