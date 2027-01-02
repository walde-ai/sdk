import { describe, expect, it, vi } from 'vitest';

import { HttpBillingRepository, BILLING_UNSUPPORTED_MESSAGE } from '@/sdk/infra/adapters/repositories/http-billing-repo';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import type { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';
import {
  WaldeAuthenticationError,
  WaldeBillingError,
  WaldeConfigurationError,
  WaldeNetworkError,
  WaldeSystemError,
  WaldeValidationError,
} from '@/sdk/domain/errors';

/**
 * The HTTP billing repository (spec issues/2026-12-19-stripe-billing,
 * spec-02): one authenticated request per operation under `/v1/billing`,
 * the payload unwrapped and its `apiVersion` stamp dropped; a refusal's
 * `metadata.error` (`billing/<code>: <sentence>`) becomes a
 * `WaldeBillingError` with the code as reason and the sentence as message;
 * a 403 becomes `forbidden`; a platform without the routes becomes a
 * `WaldeConfigurationError`.
 */

const API_VERSION = '2026-12-19';

const DETAILS = {
  configured: true,
  customerType: 'business',
  name: 'Harbour Digital Ltd',
  email: 'billing@harbourdigital.ie',
  address: { line1: '12 Grand Canal Quay', line2: '', city: 'Dublin 2', postalCode: 'D02 X576', state: '', country: 'IE' },
  taxId: { type: 'eu_vat', value: 'IE3456789KH', status: 'verified' },
  updatedAt: 1797638400000,
};

const STATUS = {
  plan: {
    productId: 'pro', priceId: 'monthly', name: 'Pro', amountEurcent: 15000, includedMicroCredits: 3000000,
    allowances: [{ category: 'project', selector: '*', unit: 'months', amount: 1 }],
    periodStart: 1797638400000, periodEnd: 1800316800000, managedBy: 'stripe', upgradeAvailable: true,
  },
  scheduledChange: { kind: 'change', at: 1800316800000, plan: { productId: 'lite', priceId: 'monthly', name: 'Lite' } },
  renewal: { at: 1800316800000, totalEurcent: 1230 },
  paymentMethod: { brand: 'visa', last4: '4242', expMonth: 8, expYear: 2028 },
  details: DETAILS,
  hasInvoices: true,
};

const CATALOG = {
  plans: [{ productId: 'lite', priceId: 'monthly', name: 'Lite', amountEurcent: 1000, includedMicroCredits: 0, allowances: [] }],
  credit: { productId: 'credit-1', priceId: 'pack', amountEurcent: 5000, maxQuantity: 200 },
  countries: [{ code: 'IE', name: 'Ireland', inSentence: 'Ireland', eu: true, consumer: true, taxIdLabel: 'VAT ID', taxIdRequired: false, postcodePattern: '.*' }],
  publishableKey: 'pk_test_51Q',
  termsUrl: 'https://walde.ai/terms',
};

const QUOTE = {
  lines: [{ kind: 'credits', name: '', quantity: 5, periodStart: 0, periodEnd: 0, prorated: false, amountEurcent: 25000 }],
  tax: { treatment: 'standard', name: 'VAT', ratePercent: '23', amountEurcent: 5750 },
  totalEurcent: 30750,
  renewal: null,
};

const PAYMENT = { paymentId: 'in_1QaZ', status: 'requires-action', clientSecret: 'pi_3Qa_secret_x' };
const REQUEST_ID = '01JFQ7Z8X9Y0A1B2C3D4E5F6G7';

type Method = 'get' | 'post' | 'put' | 'delete';

function makeRepo(reply: unknown = {}): { repo: HttpBillingRepository; http: Record<Method, ReturnType<typeof vi.fn>> } {
  const answer = (): ReturnType<typeof vi.fn> => vi.fn().mockResolvedValue({ payload: reply, metadata: {} });
  const http = { get: answer(), post: answer(), put: answer(), delete: answer() };
  return { repo: new HttpBillingRepository(new ApiClient(http as unknown as AdminHttpClient)), http };
}

/** A repository whose every request rejects as the admin HTTP client does on a non-2xx answer. */
function refusingRepo(error: Error): HttpBillingRepository {
  const reject = vi.fn().mockRejectedValue(error);
  return new HttpBillingRepository(new ApiClient({ get: reject, post: reject, put: reject, delete: reject } as unknown as AdminHttpClient));
}

function refusal(statusCode: number, message: string): Error {
  const details = { statusCode, statusMessage: 'x', url: 'https://api/v1/billing', response: { payload: {}, metadata: { error: message } } };
  if (statusCode === 403) return new WaldeAuthenticationError(message, details);
  if (statusCode >= 500) return new WaldeSystemError(message, undefined, details);
  return new WaldeValidationError(message, details);
}

describe('HttpBillingRepository', () => {
  it('reads GET /v1/billing and answers the status without the version stamp', async () => {
    const { repo, http } = makeRepo({ apiVersion: API_VERSION, billing: STATUS });
    const status = await repo.getStatus();
    expect(http.get.mock.calls[0]?.[0]).toBe('/v1/billing');
    expect(status).toEqual(STATUS);
  });

  it('reads GET /v1/billing/catalog', async () => {
    const { repo, http } = makeRepo({ apiVersion: API_VERSION, catalog: CATALOG });
    expect(await repo.getCatalog()).toEqual(CATALOG);
    expect(http.get.mock.calls[0]?.[0]).toBe('/v1/billing/catalog');
  });

  it('reads and writes the details over spec-01 route, dropping the stamp', async () => {
    const { repo, http } = makeRepo({ apiVersion: API_VERSION, ...DETAILS });
    const read = await repo.getDetails();
    expect(read).toEqual(DETAILS);
    expect('apiVersion' in read).toBe(false);
    expect(http.get.mock.calls[0]?.[0]).toBe('/v1/billing/details');

    const input = { customerType: 'business' as const, name: 'Harbour Digital Ltd', email: 'billing@harbourdigital.ie', address: DETAILS.address, taxId: 'IE3456789KH' };
    expect(await repo.setDetails(input)).toEqual(DETAILS);
    expect(http.put.mock.calls[0]).toEqual(['/v1/billing/details', input, undefined]);
  });

  it('checks a tax ID with POST /v1/billing/tax-id-checks and answers its status', async () => {
    const { repo, http } = makeRepo({ apiVersion: API_VERSION, status: 'pending' });
    expect(await repo.checkTaxId({ country: 'IE', taxId: 'IE3456789KH' })).toBe('pending');
    expect(http.post.mock.calls[0]?.slice(0, 2)).toEqual(['/v1/billing/tax-id-checks', { country: 'IE', taxId: 'IE3456789KH' }]);
  });

  it('quotes with POST /v1/billing/quotes', async () => {
    const { repo, http } = makeRepo({ apiVersion: API_VERSION, quote: QUOTE });
    const input = { kind: 'credits' as const, productId: '', priceId: '', quantity: 5 };
    expect(await repo.quote(input)).toEqual(QUOTE);
    expect(http.post.mock.calls[0]?.slice(0, 2)).toEqual(['/v1/billing/quotes', input]);
  });

  it('subscribes, buys credits, and changes the plan with the charging bodies', async () => {
    const { repo, http } = makeRepo({ apiVersion: API_VERSION, payment: PAYMENT, change: 'upgrade' });
    const subscribe = { productId: 'pro', priceId: 'monthly', paymentMethod: { kind: 'saved' as const }, expectedTotalEurcent: 18450, termsAccepted: false, requestId: REQUEST_ID };
    expect(await repo.subscribe(subscribe)).toEqual(PAYMENT);
    expect(http.post.mock.calls[0]?.slice(0, 2)).toEqual(['/v1/billing/subscription', subscribe]);

    const buy = { quantity: 5, paymentMethod: { kind: 'new' as const, paymentMethodId: 'pm_1Q' }, expectedTotalEurcent: 30750, termsAccepted: true, requestId: REQUEST_ID };
    expect(await repo.buyCredits(buy)).toEqual(PAYMENT);
    expect(http.post.mock.calls[1]?.slice(0, 2)).toEqual(['/v1/billing/credit-purchases', buy]);

    const change = { productId: 'pro', priceId: 'monthly', expectedTotalEurcent: 9443, termsAccepted: false, requestId: REQUEST_ID };
    expect(await repo.changePlan(change)).toEqual({ change: 'upgrade', payment: PAYMENT });
    expect(http.put.mock.calls[0]?.slice(0, 2)).toEqual(['/v1/billing/subscription/plan', change]);
  });

  it('answers a downgrade with a null payment', async () => {
    const { repo } = makeRepo({ apiVersion: API_VERSION, change: 'downgrade', payment: null });
    expect(await repo.changePlan({ productId: 'lite', priceId: 'monthly', expectedTotalEurcent: 0, termsAccepted: false, requestId: REQUEST_ID }))
      .toEqual({ change: 'downgrade', payment: null });
  });

  it('schedules a cancellation and keeps the plan, answering the status', async () => {
    const { repo, http } = makeRepo({ apiVersion: API_VERSION, billing: STATUS });
    expect(await repo.scheduleCancellation()).toEqual(STATUS);
    expect(http.post.mock.calls[0]?.[0]).toBe('/v1/billing/subscription/cancellation');
    expect(await repo.keepPlan()).toEqual(STATUS);
    expect(http.delete.mock.calls[0]?.[0]).toBe('/v1/billing/subscription/scheduled-change');
  });

  it('abandons a payment with DELETE /v1/billing/payments/{paymentId}, encoding the id, and accepts the empty 204', async () => {
    const answer = vi.fn().mockResolvedValue('');
    const repo = new HttpBillingRepository(new ApiClient({ delete: answer } as unknown as AdminHttpClient));
    await expect(repo.abandonPayment({ paymentId: 'in_1Q/a' })).resolves.toBeUndefined();
    expect(answer.mock.calls[0]?.[0]).toBe('/v1/billing/payments/in_1Q%2Fa');
  });

  it('creates a setup intent and saves a payment method', async () => {
    const { repo, http } = makeRepo({ apiVersion: API_VERSION, clientSecret: 'seti_x', paymentMethod: STATUS.paymentMethod });
    expect(await repo.createSetupIntent()).toEqual({ clientSecret: 'seti_x' });
    expect(http.post.mock.calls[0]?.[0]).toBe('/v1/billing/setup-intents');
    expect(await repo.setPaymentMethod({ paymentMethodId: 'pm_1Q' })).toEqual(STATUS.paymentMethod);
    expect(http.put.mock.calls[0]?.slice(0, 2)).toEqual(['/v1/billing/payment-method', { paymentMethodId: 'pm_1Q' }]);
  });

  it('lists invoices with limit and before in the query string, and reads a PDF address', async () => {
    const page = { invoices: [{ invoiceId: 'in_1', number: 'WLD-2026-0187', issuedAt: 1, description: 'd', totalEurcent: 18450, status: 'paid' }], next: 'in_1' };
    const { repo, http } = makeRepo({ apiVersion: API_VERSION, ...page, url: 'https://pay.stripe.com/invoice/x/pdf' });
    expect(await repo.listInvoices({ limit: 24, before: '' })).toEqual(page);
    expect(http.get.mock.calls[0]?.[0]).toBe('/v1/billing/invoices?limit=24');
    await repo.listInvoices({ limit: 50, before: 'cn_1Qb2' });
    expect(http.get.mock.calls[1]?.[0]).toBe('/v1/billing/invoices?limit=50&before=cn_1Qb2');
    expect(await repo.getInvoicePdfUrl({ invoiceId: 'in_1QaZ' })).toBe('https://pay.stripe.com/invoice/x/pdf');
    expect(http.get.mock.calls[2]?.[0]).toBe('/v1/billing/invoices/in_1QaZ/pdf');
  });

  it('splits metadata.error into the reason and the sentence', async () => {
    const repo = refusingRepo(refusal(402, 'billing/card-declined: Card declined: insufficient funds. Nothing was charged.'));
    const error = await repo.buyCredits({ quantity: 1, paymentMethod: { kind: 'saved' }, expectedTotalEurcent: 6150, termsAccepted: false, requestId: REQUEST_ID })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WaldeBillingError);
    expect(error).toMatchObject({ reason: 'card-declined', message: 'Card declined: insufficient funds. Nothing was charged.' });
    expect((error as WaldeBillingError).details).toMatchObject({ code: 'billing/card-declined', statusCode: 402 });
  });

  it('maps every listed code, the details codes included, and keeps the whole text when there is no sentence', async () => {
    for (const [status, text, reason, message] of [
      [409, 'billing/total-changed', 'total-changed', 'billing/total-changed'],
      [409, 'billing/details-missing: Add billing details first.', 'details-missing', 'Add billing details first.'],
      [409, 'billing/concurrent-update: Your billing details changed while saving. Try again.', 'concurrent-update', 'Your billing details changed while saving. Try again.'],
      [400, 'billing/consumer-country-unsupported: We do not support consumer accounts in France yet. Consider using a business address.', 'consumer-country-unsupported', 'We do not support consumer accounts in France yet. Consider using a business address.'],
      [404, 'billing/invoice-not-found: invoice in_x is not this tenant\'s', 'invoice-not-found', 'invoice in_x is not this tenant\'s'],
      [503, 'billing/not-configured: the Stripe key is missing', 'not-configured', 'the Stripe key is missing'],
    ] as const) {
      const error = await refusingRepo(refusal(status, text)).getStatus().catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(WaldeBillingError);
      expect(error).toMatchObject({ reason, message });
    }
  });

  it('answers forbidden with the platform\'s sentence when that names the missing permission', async () => {
    const sentence = 'You do not have permission to perform home.billing.manage. You need plan:change on the account.';
    const error = await refusingRepo(refusal(403, sentence)).keepPlan().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WaldeBillingError);
    expect(error).toMatchObject({ reason: 'forbidden', message: sentence });
  });

  it('names the owners for any other 403', async () => {
    const error = await refusingRepo(refusal(403, 'home.billing.manage')).keepPlan().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WaldeBillingError);
    expect(error).toMatchObject({ reason: 'forbidden', message: 'Only account owners can manage billing.' });
  });

  it('answers a configuration error when the platform has no billing routes', async () => {
    const notFound = new WaldeValidationError('Request failed with status 404', { statusCode: 404, response: { message: 'Not Found' } });
    const missingToken = new WaldeAuthenticationError('Missing Authentication Token', { statusCode: 403, response: { message: 'Missing Authentication Token' } });
    for (const error of [notFound, missingToken]) {
      const caught = await refusingRepo(error).getCatalog().catch((value: unknown) => value);
      expect(caught).toBeInstanceOf(WaldeConfigurationError);
      expect((caught as Error).message).toBe(BILLING_UNSUPPORTED_MESSAGE);
      expect(BILLING_UNSUPPORTED_MESSAGE).toBe('This platform version has no billing.');
    }
  });

  it('lets an unknown code and a transport failure through untouched', async () => {
    const unknown = refusal(409, 'billing/some-later-code: later');
    expect(await refusingRepo(unknown).getStatus().catch((caught: unknown) => caught)).toBe(unknown);
    const outage = refusal(502, 'Stripe is unavailable');
    expect(await refusingRepo(outage).getStatus().catch((caught: unknown) => caught)).toBe(outage);
    const network = new WaldeNetworkError('socket hang up', new Error('socket hang up'));
    expect(await refusingRepo(network).getStatus().catch((caught: unknown) => caught)).toBe(network);
  });
});
