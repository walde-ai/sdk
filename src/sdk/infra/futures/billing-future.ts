import { Future, Result } from '@/std';

import type {
  BillingCatalog,
  BillingCreditPurchaseInput,
  BillingDetails,
  BillingDetailsInput,
  BillingInvoicesInput,
  BillingInvoicesPage,
  BillingPayment,
  BillingPaymentMethod,
  BillingPaymentMethodInput,
  BillingPlanChange,
  BillingPlanChangeInput,
  BillingQuote,
  BillingQuoteInput,
  BillingSetupIntent,
  BillingStatus,
  BillingSubscribeInput,
  BillingTaxIdCheckInput,
  BillingTaxIdCheckStatus,
} from '@/sdk/domain/entities/billing';
import { WaldeUsageError } from '@/sdk/domain/errors';
import type { AutoTopUpRepository } from '@/sdk/domain/ports/out/auto-top-up-repository';
import type { BillingStandingRepository } from '@/sdk/domain/ports/out/billing-standing-repository';
import { BillingSettleFuture } from './billing-settle-future';
import { BillingStandingFuture } from './billing-standing-future';
import type { BillingRepository } from '@/sdk/domain/ports/out/billing-repository';

import { AutoTopUpFuture } from './auto-top-up-future';
import { BillingOperationFuture } from './billing-operation-future';

import {
  requireBillingText,
  validateBillingLimit,
  validateBillingQuantity,
  validateBillingRequestId,
  validateBillingString,
  validateEurcent,
  validatePaymentMethodChoice,
  validatePlanQuantity,
  validateQuoteKind,
} from './billing-params';

export interface BillingFutureParams {
  readonly billingRepo: BillingRepository;
  readonly autoTopUpRepo: AutoTopUpRepository;
  /** The standing and settlement routes (spec-04). */
  readonly billingStandingRepo: BillingStandingRepository;
}

export { BillingOperationFuture };

function refuse(name: string, next: string): never {
  throw new WaldeUsageError(`${name} is a navigation future and cannot be resolved directly. Call ${next}.`);
}

/** `billing.status()`: the plan, the scheduled change, the renewal, the card, the details (`GET /v1/billing`). */
export class BillingStatusFuture extends BillingOperationFuture<BillingStatus> {
  constructor(params: BillingFutureParams) {
    super(() => params.billingRepo.getStatus());
  }
}

/** `billing.catalog()`: what the storefront sells and the country rules (`GET /v1/billing/catalog`). */
export class BillingCatalogFuture extends BillingOperationFuture<BillingCatalog> {
  constructor(params: BillingFutureParams) {
    super(() => params.billingRepo.getCatalog());
  }
}

/** `billing.quote(input)`: the lines, the tax, and the total a charge would make (`POST /v1/billing/quotes`). */
export class BillingQuoteFuture extends BillingOperationFuture<BillingQuote> {
  constructor(params: BillingFutureParams & { input: BillingQuoteInput }) {
    const kind = validateQuoteKind(params.input?.kind);
    const input: BillingQuoteInput = {
      kind,
      productId: validateBillingString(params.input.productId, 'productId'),
      priceId: validateBillingString(params.input.priceId, 'priceId'),
      quantity: kind === 'credits' ? validateBillingQuantity(params.input.quantity) : validatePlanQuantity(params.input.quantity),
    };
    super(() => params.billingRepo.quote(input));
  }
}

/** `billing.details()`: navigation to the billing details (spec-01's route). */
export class BillingDetailsFuture extends Future<never, never> {
  constructor(private readonly params: BillingFutureParams) {
    super({ parent: undefined as never });
  }

  /** The saved details; `configured: false` until saved. */
  get(): BillingOperationFuture<BillingDetails> {
    return new BillingOperationFuture(() => this.params.billingRepo.getDetails());
  }

  /** Saves the details (`PUT /v1/billing/details`) and answers them as stored. */
  set(input: BillingDetailsInput): BillingOperationFuture<BillingDetails> {
    return new BillingOperationFuture(() => this.params.billingRepo.setDetails(input));
  }

  /** Asks Stripe to verify a VAT ID before saving it (`POST /v1/billing/tax-id-checks`). */
  checkTaxId(input: BillingTaxIdCheckInput): BillingOperationFuture<BillingTaxIdCheckStatus> {
    const check: BillingTaxIdCheckInput = {
      country: requireBillingText(input?.country, 'country'),
      taxId: requireBillingText(input?.taxId, 'taxId'),
    };
    return new BillingOperationFuture(() => this.params.billingRepo.checkTaxId(check));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('BillingDetailsFuture', '.get(), .set(input) or .checkTaxId(input)');
  }
}

/** `billing.plan()`: navigation to the plan's writes. */
export class BillingPlanFuture extends Future<never, never> {
  constructor(private readonly params: BillingFutureParams) {
    super({ parent: undefined as never });
  }

  /** A first subscription (`POST /v1/billing/subscription`). */
  subscribe(input: BillingSubscribeInput): BillingOperationFuture<BillingPayment> {
    const body: BillingSubscribeInput = {
      productId: requireBillingText(input?.productId, 'productId'),
      priceId: requireBillingText(input.priceId, 'priceId'),
      paymentMethod: validatePaymentMethodChoice(input.paymentMethod),
      expectedTotalEurcent: validateEurcent(input.expectedTotalEurcent, 'expectedTotalEurcent'),
      termsAccepted: input.termsAccepted === true,
      requestId: validateBillingRequestId(input.requestId),
    };
    return new BillingOperationFuture(() => this.params.billingRepo.subscribe(body));
  }

  /** An upgrade, paid now with the saved card, or a downgrade at the renewal (`PUT /v1/billing/subscription/plan`). */
  change(input: BillingPlanChangeInput): BillingOperationFuture<BillingPlanChange> {
    const body: BillingPlanChangeInput = {
      productId: requireBillingText(input?.productId, 'productId'),
      priceId: requireBillingText(input.priceId, 'priceId'),
      expectedTotalEurcent: validateEurcent(input.expectedTotalEurcent, 'expectedTotalEurcent'),
      termsAccepted: input.termsAccepted === true,
      requestId: validateBillingRequestId(input.requestId),
    };
    return new BillingOperationFuture(() => this.params.billingRepo.changePlan(body));
  }

  /** Cancels at the period end (`POST /v1/billing/subscription/cancellation`); answers the status. */
  cancel(): BillingOperationFuture<BillingStatus> {
    return new BillingOperationFuture(() => this.params.billingRepo.scheduleCancellation());
  }

  /** Keeps the plan: clears a scheduled cancellation or downgrade (`DELETE /v1/billing/subscription/scheduled-change`). */
  keep(): BillingOperationFuture<BillingStatus> {
    return new BillingOperationFuture(() => this.params.billingRepo.keepPlan());
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('BillingPlanFuture', '.subscribe(input), .change(input), .cancel() or .keep()');
  }
}

/** `billing.credits()`: navigation to the credit purchase. */
export class BillingCreditsFuture extends Future<never, never> {
  constructor(private readonly params: BillingFutureParams) {
    super({ parent: undefined as never });
  }

  /** Buys whole credits (`POST /v1/billing/credit-purchases`). */
  buy(input: BillingCreditPurchaseInput): BillingOperationFuture<BillingPayment> {
    const body: BillingCreditPurchaseInput = {
      quantity: validateBillingQuantity(input?.quantity),
      paymentMethod: validatePaymentMethodChoice(input.paymentMethod),
      expectedTotalEurcent: validateEurcent(input.expectedTotalEurcent, 'expectedTotalEurcent'),
      termsAccepted: input.termsAccepted === true,
      requestId: validateBillingRequestId(input.requestId),
    };
    return new BillingOperationFuture(() => this.params.billingRepo.buyCredits(body));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('BillingCreditsFuture', '.buy(input)');
  }
}

/** `billing.payment({ paymentId })`: navigation to one charge. */
export class BillingPaymentFuture extends Future<never, never> {
  constructor(private readonly params: BillingFutureParams & { paymentId: string }) {
    super({ parent: undefined as never });
  }

  /** Abandons a payment that was never confirmed (`DELETE /v1/billing/payments/{paymentId}`). */
  abandon(): BillingOperationFuture<void> {
    return new BillingOperationFuture(() => this.params.billingRepo.abandonPayment({ paymentId: this.params.paymentId }));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('BillingPaymentFuture', '.abandon()');
  }
}

/** `billing.paymentMethod()`: navigation to the saved card. */
export class BillingPaymentMethodFuture extends Future<never, never> {
  constructor(private readonly params: BillingFutureParams) {
    super({ parent: undefined as never });
  }

  /** A SetupIntent for the hub's Card Element (`POST /v1/billing/setup-intents`). */
  setupIntent(): BillingOperationFuture<BillingSetupIntent> {
    return new BillingOperationFuture(() => this.params.billingRepo.createSetupIntent());
  }

  /** Saves a confirmed payment method as the card (`PUT /v1/billing/payment-method`). */
  set(input: BillingPaymentMethodInput): BillingOperationFuture<BillingPaymentMethod> {
    const body: BillingPaymentMethodInput = { paymentMethodId: requireBillingText(input?.paymentMethodId, 'paymentMethodId') };
    return new BillingOperationFuture(() => this.params.billingRepo.setPaymentMethod(body));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('BillingPaymentMethodFuture', '.setupIntent() or .set(input)');
  }
}

/** `billing.invoices()`: navigation to the invoice list. */
export class BillingInvoicesFuture extends Future<never, never> {
  constructor(private readonly params: BillingFutureParams) {
    super({ parent: undefined as never });
  }

  /** The paid invoices newest first (`GET /v1/billing/invoices`); `limit` is an integer from 1 to 50. */
  list(input: BillingInvoicesInput): BillingOperationFuture<BillingInvoicesPage> {
    const limit = validateBillingLimit(input?.limit);
    const before = input.before === undefined ? '' : validateBillingString(input.before, 'before');
    return new BillingOperationFuture(() => this.params.billingRepo.listInvoices({ limit, before }));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('BillingInvoicesFuture', '.list({ limit })');
  }
}

/** `billing.invoice({ invoiceId })`: navigation to one invoice. */
export class BillingInvoiceFuture extends Future<never, never> {
  constructor(private readonly params: BillingFutureParams & { invoiceId: string }) {
    super({ parent: undefined as never });
  }

  /** The invoice's current PDF address, read from Stripe at request time (`GET /v1/billing/invoices/{id}/pdf`). */
  pdfUrl(): BillingOperationFuture<string> {
    return new BillingOperationFuture(() => this.params.billingRepo.getInvoicePdfUrl({ invoiceId: this.params.invoiceId }));
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('BillingInvoiceFuture', '.pdfUrl()');
  }
}

/**
 * `admin.billing()` (spec issues/2026-12-19-stripe-billing, spec-02): the
 * tenant's plan, credits, card, details, and invoices, for account owners.
 * Pure navigation; every leaf resolves through the `BillingRepository`
 * and is never mediated, because billing is live state.
 */
export class BillingFuture extends Future<never, never> {
  constructor(private readonly params: BillingFutureParams) {
    super({ parent: undefined as never });
  }

  status(): BillingStatusFuture {
    return new BillingStatusFuture(this.params);
  }

  catalog(): BillingCatalogFuture {
    return new BillingCatalogFuture(this.params);
  }

  details(): BillingDetailsFuture {
    return new BillingDetailsFuture(this.params);
  }

  quote(input: BillingQuoteInput): BillingQuoteFuture {
    return new BillingQuoteFuture({ ...this.params, input });
  }

  plan(): BillingPlanFuture {
    return new BillingPlanFuture(this.params);
  }

  credits(): BillingCreditsFuture {
    return new BillingCreditsFuture(this.params);
  }

  payment(params: { paymentId: string }): BillingPaymentFuture {
    return new BillingPaymentFuture({ ...this.params, paymentId: requireBillingText(params?.paymentId, 'paymentId') });
  }

  paymentMethod(): BillingPaymentMethodFuture {
    return new BillingPaymentMethodFuture(this.params);
  }

  invoices(): BillingInvoicesFuture {
    return new BillingInvoicesFuture(this.params);
  }

  /** Auto top-up's settings and state (spec-03). */
  autoTopUp(): AutoTopUpFuture {
    return new AutoTopUpFuture({ autoTopUpRepo: this.params.autoTopUpRepo });
  }

  /** The billing standing: the stage, the deadlines, and what is overdue (spec-04). */
  standing(): BillingStandingFuture {
    return new BillingStandingFuture({ billingStandingRepo: this.params.billingStandingRepo });
  }

  /** The overdue settlement: `preview()` then `pay({ dueEurcent })` (spec-04). */
  settle(): BillingSettleFuture {
    return new BillingSettleFuture({ billingStandingRepo: this.params.billingStandingRepo });
  }

  invoice(params: { invoiceId: string }): BillingInvoiceFuture {
    return new BillingInvoiceFuture({ ...this.params, invoiceId: requireBillingText(params?.invoiceId, 'invoiceId') });
  }

  async resolve(): Promise<Result<never, string>> {
    return refuse('BillingFuture', '.status(), .catalog(), .details(), .quote(input), .plan(), .credits(), .payment(params), .paymentMethod(), .invoices(), .invoice(params), .autoTopUp(), .standing() or .settle()');
  }
}
