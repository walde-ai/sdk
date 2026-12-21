import { describe, expect, it, vi } from 'vitest';

import type { BillingRepository } from '@/sdk/domain/ports/out/billing-repository';
import type { BillingStatus } from '@/sdk/domain/entities/billing';
import { WaldeBillingError, WaldeConfigurationError, WaldeUnexpectedError, WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import { BillingFuture } from '@/sdk/infra/futures/billing-future';
import { BILLING_REQUEST_ID_PATTERN, mintBillingRequestId } from '@/sdk/infra/futures/billing-params';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { WaldeAdminBrowser, type WaldeAdminBrowserConfig } from '@/sdk/infra/futures/walde-admin-browser';

/**
 * `admin.billing()` (spec issues/2026-12-19-stripe-billing, spec-02):
 * navigation futures refuse `resolve()` with `WaldeUsageError`, leaves call
 * the `BillingRepository` and answer `Result`, the parameters are checked
 * when the chain is built, and both admin roots expose the chain.
 */

const REQUEST_ID = '01JFQ7Z8X9Y0A1B2C3D4E5F6G7';

const STATUS: BillingStatus = {
  plan: null,
  scheduledChange: null,
  renewal: null,
  paymentMethod: null,
  details: {
    configured: false, customerType: '', name: '', email: '',
    address: { line1: '', line2: '', city: '', postalCode: '', state: '', country: '' },
    taxId: { type: '', value: '', status: '' },
    updatedAt: 0,
  },
  hasInvoices: false,
};

const PAYMENT = { paymentId: 'in_1QaZ', status: 'succeeded' as const, clientSecret: '' };

function makeRepo(overrides: Partial<BillingRepository> = {}): BillingRepository {
  return {
    getStatus: vi.fn(async () => STATUS),
    getCatalog: vi.fn(async () => ({ plans: [], credit: { productId: 'credit-1', priceId: 'pack', amountEurcent: 5000, maxQuantity: 200 }, countries: [], publishableKey: 'pk', termsUrl: 't' })),
    getDetails: vi.fn(async () => STATUS.details),
    setDetails: vi.fn(async () => STATUS.details),
    checkTaxId: vi.fn(async () => 'verified' as const),
    quote: vi.fn(async () => ({ lines: [], tax: { treatment: 'none' as const, name: '', ratePercent: '0', amountEurcent: 0 }, totalEurcent: 0, renewal: null })),
    subscribe: vi.fn(async () => PAYMENT),
    changePlan: vi.fn(async () => ({ change: 'downgrade' as const, payment: null })),
    scheduleCancellation: vi.fn(async () => STATUS),
    keepPlan: vi.fn(async () => STATUS),
    buyCredits: vi.fn(async () => PAYMENT),
    abandonPayment: vi.fn(async () => undefined),
    createSetupIntent: vi.fn(async () => ({ clientSecret: 'seti_x' })),
    setPaymentMethod: vi.fn(async () => ({ brand: 'visa', last4: '4242', expMonth: 8, expYear: 2028 })),
    listInvoices: vi.fn(async () => ({ invoices: [], next: '' })),
    getInvoicePdfUrl: vi.fn(async () => 'https://pay.stripe.com/invoice/x/pdf'),
    ...overrides,
  };
}

function billings(repo: BillingRepository): BillingFuture[] {
  return [
    new WaldeAdmin({ billingRepo: repo } as unknown as ConstructorParameters<typeof WaldeAdmin>[0]).billing(),
    new WaldeAdminBrowser({ billingRepo: repo } as unknown as WaldeAdminBrowserConfig).billing(),
  ];
}

describe('admin.billing()', () => {
  it('navigation futures refuse direct resolution with WaldeUsageError', async () => {
    const billing = new BillingFuture({ billingRepo: makeRepo(), autoTopUpRepo: { get: vi.fn(), set: vi.fn() }, billingStandingRepo: {} as never });
    for (const navigation of [
      billing, billing.details(), billing.plan(), billing.credits(), billing.paymentMethod(), billing.invoices(),
      billing.payment({ paymentId: 'in_1' }), billing.invoice({ invoiceId: 'in_1' }),
    ]) {
      await expect(navigation.resolve()).rejects.toBeInstanceOf(WaldeUsageError);
    }
  });

  it('every leaf calls the repository on the node and the browser admin', async () => {
    const repo = makeRepo();
    for (const billing of billings(repo)) {
      expect((await billing.status().resolve()).unwrap()).toEqual(STATUS);
      expect((await billing.catalog().resolve()).unwrap().credit.maxQuantity).toBe(200);
      expect((await billing.details().get().resolve()).unwrap()).toEqual(STATUS.details);
      const details = { customerType: 'business' as const, name: 'H', email: 'e@x', address: STATUS.details.address, taxId: '' };
      expect((await billing.details().set(details).resolve()).unwrap()).toEqual(STATUS.details);
      expect((await billing.details().checkTaxId({ country: 'IE', taxId: 'IE3456789KH' }).resolve()).unwrap()).toBe('verified');
      expect((await billing.quote({ kind: 'credits', productId: '', priceId: '', quantity: 5 }).resolve()).unwrap().totalEurcent).toBe(0);
      expect((await billing.plan().subscribe({ productId: 'pro', priceId: 'monthly', paymentMethod: { kind: 'saved' }, expectedTotalEurcent: 18450, termsAccepted: false, requestId: REQUEST_ID }).resolve()).unwrap()).toEqual(PAYMENT);
      expect((await billing.plan().change({ productId: 'lite', priceId: 'monthly', expectedTotalEurcent: 0, termsAccepted: false, requestId: REQUEST_ID }).resolve()).unwrap()).toEqual({ change: 'downgrade', payment: null });
      expect((await billing.plan().cancel().resolve()).unwrap()).toEqual(STATUS);
      expect((await billing.plan().keep().resolve()).unwrap()).toEqual(STATUS);
      expect((await billing.credits().buy({ quantity: 5, paymentMethod: { kind: 'saved' }, expectedTotalEurcent: 30750, termsAccepted: false, requestId: REQUEST_ID }).resolve()).unwrap()).toEqual(PAYMENT);
      expect((await billing.payment({ paymentId: 'in_1QaZ' }).abandon().resolve()).isOk()).toBe(true);
      expect((await billing.paymentMethod().setupIntent().resolve()).unwrap()).toEqual({ clientSecret: 'seti_x' });
      expect((await billing.paymentMethod().set({ paymentMethodId: 'pm_1Q' }).resolve()).unwrap().last4).toBe('4242');
      expect((await billing.invoices().list({ limit: 24 }).resolve()).unwrap()).toEqual({ invoices: [], next: '' });
      expect((await billing.invoice({ invoiceId: 'in_1QaZ' }).pdfUrl().resolve()).unwrap()).toBe('https://pay.stripe.com/invoice/x/pdf');
    }
    expect(repo.listInvoices).toHaveBeenCalledWith({ limit: 24, before: '' });
    expect(repo.abandonPayment).toHaveBeenCalledWith({ paymentId: 'in_1QaZ' });
    expect(repo.getInvoicePdfUrl).toHaveBeenCalledWith({ invoiceId: 'in_1QaZ' });
    expect(repo.buyCredits).toHaveBeenCalledWith({ quantity: 5, paymentMethod: { kind: 'saved' }, expectedTotalEurcent: 30750, termsAccepted: false, requestId: REQUEST_ID });
  });

  it('nothing runs before resolve()', () => {
    const repo = makeRepo();
    const billing = new BillingFuture({ billingRepo: repo, autoTopUpRepo: { get: vi.fn(), set: vi.fn() }, billingStandingRepo: {} as never });
    billing.status();
    billing.credits().buy({ quantity: 1, paymentMethod: { kind: 'saved' }, expectedTotalEurcent: 6150, termsAccepted: false, requestId: REQUEST_ID });
    expect(repo.getStatus).not.toHaveBeenCalled();
    expect(repo.buyCredits).not.toHaveBeenCalled();
  });

  it('validates quantity, requestId and limit when the chain is built', () => {
    const billing = new BillingFuture({ billingRepo: makeRepo(), autoTopUpRepo: { get: vi.fn(), set: vi.fn() }, billingStandingRepo: {} as never });
    const buy = (patch: Record<string, unknown>) => () => billing.credits().buy({
      quantity: 1, paymentMethod: { kind: 'saved' }, expectedTotalEurcent: 6150, termsAccepted: false, requestId: REQUEST_ID, ...patch,
    } as never);
    for (const quantity of [0, -1, 1.5, Number.NaN, '5']) {
      expect(buy({ quantity })).toThrow(WaldeValidationError);
      expect(() => billing.quote({ kind: 'credits', productId: '', priceId: '', quantity } as never)).toThrow('quantity must be a positive integer.');
    }
    for (const requestId of ['', 'not-a-ulid', '01JFQ7Z8X9Y0A1B2C3D4E5F6G', '81JFQ7Z8X9Y0A1B2C3D4E5F6G7', '01JFQ7Z8X9Y0A1B2C3D4E5F6GU']) {
      expect(buy({ requestId })).toThrow('requestId must be a ULID.');
      expect(() => billing.plan().subscribe({ productId: 'pro', priceId: 'monthly', paymentMethod: { kind: 'saved' }, expectedTotalEurcent: 0, termsAccepted: false, requestId })).toThrow(WaldeValidationError);
      expect(() => billing.plan().change({ productId: 'pro', priceId: 'monthly', expectedTotalEurcent: 0, termsAccepted: false, requestId })).toThrow(WaldeValidationError);
    }
    for (const limit of [0, 51, 2.5, Number.NaN, '24']) {
      expect(() => billing.invoices().list({ limit } as never)).toThrow('limit must be an integer from 1 to 50.');
    }
    expect(() => billing.quote({ kind: 'renew', productId: '', priceId: '', quantity: 1 } as never)).toThrow(WaldeValidationError);
    expect(() => billing.quote({ kind: 'subscribe', productId: 'pro', priceId: 'monthly', quantity: -1 })).toThrow(WaldeValidationError);
    expect(buy({ paymentMethod: { kind: 'new', paymentMethodId: '' } })).toThrow(WaldeValidationError);
    expect(buy({ expectedTotalEurcent: -1 })).toThrow(WaldeValidationError);
    expect(() => billing.payment({ paymentId: '' })).toThrow(WaldeValidationError);
    expect(() => billing.invoice({ invoiceId: '' })).toThrow(WaldeValidationError);
    expect(() => billing.paymentMethod().set({ paymentMethodId: '' })).toThrow(WaldeValidationError);
    expect(() => billing.quote({ kind: 'subscribe', productId: 'pro', priceId: 'monthly', quantity: 0 })).not.toThrow();
  });

  it('a refusal resolves to err with the repository error; a stray throw becomes a WaldeError', async () => {
    const declined = new WaldeBillingError('card-declined', 'Card declined: insufficient funds. Nothing was charged.');
    const unsupported = new WaldeConfigurationError('This platform version has no billing.');
    const repo = makeRepo({
      buyCredits: vi.fn(async () => { throw declined; }),
      getStatus: vi.fn(async () => { throw unsupported; }),
      getCatalog: vi.fn(async () => { throw new TypeError('boom'); }),
    });
    const billing = new BillingFuture({ billingRepo: repo, autoTopUpRepo: { get: vi.fn(), set: vi.fn() }, billingStandingRepo: {} as never });
    expect((await billing.credits().buy({ quantity: 1, paymentMethod: { kind: 'saved' }, expectedTotalEurcent: 6150, termsAccepted: false, requestId: REQUEST_ID }).resolve()).unwrapErr()).toBe(declined);
    expect((await billing.status().resolve()).unwrapErr()).toBe(unsupported);
    expect((await billing.catalog().resolve()).unwrapErr()).toBeInstanceOf(WaldeUnexpectedError);
  });

  it('mints request ids that are ULIDs, distinct, and ordered by time', () => {
    const first = mintBillingRequestId(() => 1797638400000);
    const second = mintBillingRequestId(() => 1797638400001);
    expect(first).toMatch(BILLING_REQUEST_ID_PATTERN);
    expect(second).toMatch(BILLING_REQUEST_ID_PATTERN);
    expect(first).not.toBe(second);
    expect(first.slice(0, 10) < second.slice(0, 10)).toBe(true);
    expect(mintBillingRequestId()).toHaveLength(26);
  });
});
