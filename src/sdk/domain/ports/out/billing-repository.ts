import type {
  BillingCatalog,
  BillingCreditPurchaseInput,
  BillingDetails,
  BillingDetailsInput,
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

/**
 * Port for the customer billing routes (spec
 * issues/2026-12-19-stripe-billing, spec-02, with spec-01's details), every
 * one resolved server-side from the caller's credential. A refusal rejects
 * with a `WaldeBillingError`; a platform without the routes with a
 * `WaldeConfigurationError`; anything else with the transport's error.
 */
export interface BillingRepository {
  getStatus(): Promise<BillingStatus>;
  getCatalog(): Promise<BillingCatalog>;
  getDetails(): Promise<BillingDetails>;
  setDetails(input: BillingDetailsInput): Promise<BillingDetails>;
  checkTaxId(input: BillingTaxIdCheckInput): Promise<BillingTaxIdCheckStatus>;
  quote(input: BillingQuoteInput): Promise<BillingQuote>;
  subscribe(input: BillingSubscribeInput): Promise<BillingPayment>;
  changePlan(input: BillingPlanChangeInput): Promise<BillingPlanChange>;
  /** Schedules the cancellation at the period end; answers the status after it. */
  scheduleCancellation(): Promise<BillingStatus>;
  /** Clears the scheduled cancellation or downgrade; answers the status after it. */
  keepPlan(): Promise<BillingStatus>;
  buyCredits(input: BillingCreditPurchaseInput): Promise<BillingPayment>;
  /** Abandons a payment that was never confirmed. */
  abandonPayment(input: { paymentId: string }): Promise<void>;
  createSetupIntent(): Promise<BillingSetupIntent>;
  setPaymentMethod(input: BillingPaymentMethodInput): Promise<BillingPaymentMethod>;
  listInvoices(input: { limit: number; before: string }): Promise<BillingInvoicesPage>;
  getInvoicePdfUrl(input: { invoiceId: string }): Promise<string>;
}
