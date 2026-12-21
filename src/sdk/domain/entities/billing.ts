/**
 * The customer billing entities (spec issues/2026-12-19-stripe-billing,
 * spec-02): what `admin.billing()` reads and writes over the
 * `/v1/billing...` routes of the `2026-12-19` contract. Every amount is in
 * euro cents and net of VAT unless its name says it includes it, every
 * credit figure is in micro-credits, and every instant is an
 * epoch-millisecond number. The entities mirror the wire and drop its
 * `apiVersion`.
 */

/** `business` or `consumer`; the empty string while the details were never saved. */
export type BillingCustomerType = 'business' | 'consumer' | '';

/** The VAT ID's type, derived from the country; the empty string when there is none. */
export type BillingTaxIdType = 'eu_vat' | 'gb_vat' | '';

/** Stripe's verification of the VAT ID against VIES or HMRC; the empty string when there is none. */
export type BillingTaxIdStatus = 'pending' | 'verified' | 'unverified' | 'unavailable' | '';

/** The billing address; `line2` and `state` are the empty string when absent. */
export interface BillingAddress {
  readonly line1: string;
  readonly line2: string;
  readonly city: string;
  readonly postalCode: string;
  /** A US address carries its two-letter state. */
  readonly state: string;
  /** ISO 3166-1 alpha-2. */
  readonly country: string;
}

export interface BillingTaxId {
  readonly type: BillingTaxIdType;
  readonly value: string;
  readonly status: BillingTaxIdStatus;
}

/** The tenant's legal identity for invoices and tax (spec-01's `GET /v1/billing/details`). */
export interface BillingDetails {
  /** `false` while the tenant never saved its details. */
  readonly configured: boolean;
  readonly customerType: BillingCustomerType;
  readonly name: string;
  readonly email: string;
  readonly address: BillingAddress;
  readonly taxId: BillingTaxId;
  /** Epoch ms of the last save; zero when never saved. */
  readonly updatedAt: number;
}

/** The body of `details().set()`: every field is required; `line2`, `state`, and `taxId` may be empty. */
export interface BillingDetailsInput {
  readonly customerType: 'business' | 'consumer';
  readonly name: string;
  readonly email: string;
  readonly address: BillingAddress;
  /** The VAT ID, or the empty string. */
  readonly taxId: string;
}

/** The input of `details().checkTaxId()`. */
export interface BillingTaxIdCheckInput {
  /** ISO 3166-1 alpha-2. */
  readonly country: string;
  readonly taxId: string;
}

/** What a tax ID check answers; `pending` when Stripe did not finish verifying within five seconds. */
export type BillingTaxIdCheckStatus = 'verified' | 'unverified' | 'unavailable' | 'pending';

/** One allowance of a plan, in the catalog's units (storage and egress in GB, compute in GB-hours). */
export interface BillingAllowance {
  readonly category: string;
  readonly selector: string;
  readonly unit: string;
  readonly amount: number;
}

/** A plan named by its product and price. */
export interface BillingPlanRef {
  readonly productId: string;
  readonly priceId: string;
  readonly name: string;
}

/** A plan the storefront sells, with its price row in force now. */
export interface BillingCatalogPlan extends BillingPlanRef {
  /** The monthly price, net of VAT. */
  readonly amountEurcent: number;
  readonly includedMicroCredits: number;
  readonly allowances: readonly BillingAllowance[];
}

/** Who bills a subscription: Stripe, or staff on the manual rail (the hub then hides every plan action). */
export type BillingManagedBy = 'stripe' | 'staff';

/** The live plan of the tenant. */
export interface BillingPlan extends BillingCatalogPlan {
  readonly periodStart: number;
  readonly periodEnd: number;
  readonly managedBy: BillingManagedBy;
  /** False in the 24 hours before a renewal. */
  readonly upgradeAvailable: boolean;
}

/** A change waiting for the renewal: a cancellation, or a change to another plan (a downgrade). */
export type BillingScheduledChange =
  | { readonly kind: 'cancel'; readonly at: number; readonly plan: null }
  | { readonly kind: 'change'; readonly at: number; readonly plan: BillingPlanRef };

/** The next renewal of the plan in force then, VAT included. */
export interface BillingRenewal {
  readonly at: number;
  readonly totalEurcent: number;
}

/** The saved card. */
export interface BillingPaymentMethod {
  /** Stripe's brand: `visa`, `mastercard`, `amex`, ... */
  readonly brand: string;
  readonly last4: string;
  readonly expMonth: number;
  readonly expYear: number;
}

/** What `billing.status()` answers (`GET /v1/billing`). */
export interface BillingStatus {
  /** `null` without a live subscription. */
  readonly plan: BillingPlan | null;
  readonly scheduledChange: BillingScheduledChange | null;
  /** `null` without a plan or with a cancellation scheduled. */
  readonly renewal: BillingRenewal | null;
  /** `null` until a card is saved. */
  readonly paymentMethod: BillingPaymentMethod | null;
  readonly details: BillingDetails;
  readonly hasInvoices: boolean;
}

/** The credit the storefront sells in whole credits. */
export interface BillingCreditOffer {
  readonly productId: string;
  readonly priceId: string;
  /** The price of one credit, net of VAT. */
  readonly amountEurcent: number;
  /** The most credits one purchase buys. */
  readonly maxQuantity: number;
}

/** One country of the billing details form, with the rules the server applies. */
export interface BillingCountry {
  readonly code: string;
  readonly name: string;
  /** The name as a sentence uses it (`the United Kingdom`). */
  readonly inSentence: string;
  readonly eu: boolean;
  /** Whether a consumer may bill from this country. */
  readonly consumer: boolean;
  /** `VAT ID` in the EU and the UK, the empty string elsewhere (no field). */
  readonly taxIdLabel: string;
  readonly taxIdRequired: boolean;
  readonly postcodePattern: string;
}

/** What `billing.catalog()` answers (`GET /v1/billing/catalog`). */
export interface BillingCatalog {
  /** Ordered by `amountEurcent`. */
  readonly plans: readonly BillingCatalogPlan[];
  readonly credit: BillingCreditOffer;
  /** Every ISO 3166-1 alpha-2 country, sorted by name. */
  readonly countries: readonly BillingCountry[];
  /** Stripe's publishable key, for the hub's Card Element. */
  readonly publishableKey: string;
  readonly termsUrl: string;
}

/** What a quote prices: a first subscription, an upgrade, or credits. */
export type BillingQuoteKind = 'subscribe' | 'change' | 'credits';

/** The input of `billing.quote()`: `productId` and `priceId` empty and `quantity` from 1 for credits; `quantity` 0 for a plan. */
export interface BillingQuoteInput {
  readonly kind: BillingQuoteKind;
  readonly productId: string;
  readonly priceId: string;
  readonly quantity: number;
}

/** One line of a quote. */
export interface BillingQuoteLine {
  readonly kind: 'plan' | 'credits';
  /** The plan's name; the empty string for credits. */
  readonly name: string;
  readonly quantity: number;
  /** Zero for credits. */
  readonly periodStart: number;
  /** Zero for credits. */
  readonly periodEnd: number;
  readonly prorated: boolean;
  readonly amountEurcent: number;
}

/** How the tax of a quote is computed: Stripe's standard rate, the reverse charge, or none. */
export type BillingTaxTreatment = 'standard' | 'reverse-charge' | 'none';

export interface BillingQuoteTax {
  readonly treatment: BillingTaxTreatment;
  /** The tax's display name (`VAT`). */
  readonly name: string;
  /** The rate as a decimal string (`23`). */
  readonly ratePercent: string;
  readonly amountEurcent: number;
}

/** What `billing.quote()` answers. */
export interface BillingQuote {
  readonly lines: readonly BillingQuoteLine[];
  readonly tax: BillingQuoteTax;
  /** What is charged today, VAT included. */
  readonly totalEurcent: number;
  /** The next renewal after an upgrade; `null` for the other kinds. */
  readonly renewal: BillingRenewal | null;
}

/** The card a charge pays with: the saved one, or one the hub's Card Element just created. */
export type BillingPaymentMethodChoice =
  | { readonly kind: 'saved' }
  | { readonly kind: 'new'; readonly paymentMethodId: string };

/** The input of `plan().subscribe()`. */
export interface BillingSubscribeInput {
  readonly productId: string;
  readonly priceId: string;
  readonly paymentMethod: BillingPaymentMethodChoice;
  /** The quoted total; a different invoice total refuses with `total-changed` and charges nothing. */
  readonly expectedTotalEurcent: number;
  /** Must be true for a consumer. */
  readonly termsAccepted: boolean;
  /** A ULID minted once per dialog or command; a repeated call charges once. */
  readonly requestId: string;
}

/** The input of `plan().change()`: an upgrade pays with the saved card now; a downgrade waits for the renewal. */
export interface BillingPlanChangeInput {
  readonly productId: string;
  readonly priceId: string;
  /** The quoted total of an upgrade; zero for a downgrade. */
  readonly expectedTotalEurcent: number;
  readonly termsAccepted: boolean;
  readonly requestId: string;
}

/** The input of `credits().buy()`. */
export interface BillingCreditPurchaseInput {
  readonly quantity: number;
  readonly paymentMethod: BillingPaymentMethodChoice;
  readonly expectedTotalEurcent: number;
  readonly termsAccepted: boolean;
  readonly requestId: string;
}

/** A charge's state: paid, or waiting for the bank's authentication (3D Secure). */
export type BillingPaymentStatus = 'succeeded' | 'requires-action';

/** What a charge answers. */
export interface BillingPayment {
  readonly paymentId: string;
  readonly status: BillingPaymentStatus;
  /** The secret the hub runs Stripe's next action with; the empty string once succeeded. */
  readonly clientSecret: string;
}

/** What `plan().change()` answers: an upgrade with its payment, or a downgrade without one. */
export type BillingPlanChange =
  | { readonly change: 'upgrade'; readonly payment: BillingPayment }
  | { readonly change: 'downgrade'; readonly payment: null };

/** What `paymentMethod().setupIntent()` answers. */
export interface BillingSetupIntent {
  readonly clientSecret: string;
}

/** The input of `paymentMethod().set()`. */
export interface BillingPaymentMethodInput {
  readonly paymentMethodId: string;
}

/** An invoice's state in the list: `paid`, `refunded` (a credit note), or `open` (spec-04). */
export type BillingInvoiceStatus = 'paid' | 'refunded' | 'open';

/** One row of the invoice list. */
export interface BillingInvoice {
  readonly invoiceId: string;
  readonly number: string;
  readonly issuedAt: number;
  /** The document text, formatted by the API in UTC. */
  readonly description: string;
  /** VAT included; negative for a credit note. */
  readonly totalEurcent: number;
  readonly status: BillingInvoiceStatus;
}

/** A page of the invoice list, newest first. */
export interface BillingInvoicesPage {
  readonly invoices: readonly BillingInvoice[];
  /** The `before` of the next page; the empty string on the last. */
  readonly next: string;
}

/** The input of `invoices().list()`: `limit` 1 to 50; `before` the `next` of the previous page, or empty. */
export interface BillingInvoicesInput {
  readonly limit: number;
  readonly before?: string;
}
