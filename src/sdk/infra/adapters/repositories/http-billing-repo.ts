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
import { WaldeBillingError, WaldeConfigurationError, isWaldeBillingErrorReason } from '@/sdk/domain/errors';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import type { BillingRepository } from '@/sdk/domain/ports/out/billing-repository';

import { isMissingDeployStatusRoute } from './writer-api-cloud-api-deploy-status-repo';

/** The message of a billing call on a platform without the routes. */
export const BILLING_UNSUPPORTED_MESSAGE = 'This platform version has no billing.';

/** The message of a `403` that names no permission, from a platform whose members have none. */
export const BILLING_FORBIDDEN_MESSAGE = 'Only account owners can manage billing.';

/** Every answer of the `2026-12-19` contract carries its stamp beside the payload's members. */
type Stamped<T> = T & { readonly apiVersion: string };

/** How the platform ends the sentence of a refusal that names the missing permission, such as `You need plan:change on the account.` */
const NAMES_A_PERMISSION = /\bneeds? [a-zA-Z]+:[a-zA-Z]+ on /;

const CODE_PATTERN = /^billing\/([a-z0-9-]+)(?::\s*([\s\S]*))?$/;

/**
 * {@link BillingRepository} over the Walde API (spec
 * issues/2026-12-19-stripe-billing, spec-02). Every route sits under
 * `/v1/billing` and answers the `2026-12-19` contract; the repository drops
 * the stamp and unwraps the member each route names. A refusal's
 * `metadata.error` is `billing/<code>: <sentence>`: a listed code becomes a
 * `WaldeBillingError` whose message is the sentence (the whole text when it
 * has none), a `403` becomes `forbidden` with the platform's sentence when it
 * names the missing permission, and the API Gateway's answer to an
 * unknown route (a `404`, or a `403` "Missing Authentication Token", without
 * the response envelope) becomes a `WaldeConfigurationError`. Every other
 * failure, an unknown code included, propagates untouched.
 */
export class HttpBillingRepository implements BillingRepository {
  private static readonly BASE_PATH = '/v1/billing';

  constructor(private readonly backend: BackendCommunication) {}

  async getStatus(): Promise<BillingStatus> {
    const data = await this.call(() => this.backend.get<Stamped<{ billing: BillingStatus }>>(this.path('')));
    return data.billing;
  }

  async getCatalog(): Promise<BillingCatalog> {
    const data = await this.call(() => this.backend.get<Stamped<{ catalog: BillingCatalog }>>(this.path('/catalog')));
    return data.catalog;
  }

  async getDetails(): Promise<BillingDetails> {
    const data = await this.call(() => this.backend.get<Stamped<BillingDetails>>(this.path('/details')));
    return this.unstamp(data);
  }

  async setDetails(input: BillingDetailsInput): Promise<BillingDetails> {
    const data = await this.call(() => this.backend.put<Stamped<BillingDetails>>(this.path('/details'), input));
    return this.unstamp(data);
  }

  async checkTaxId(input: BillingTaxIdCheckInput): Promise<BillingTaxIdCheckStatus> {
    const data = await this.call(() =>
      this.backend.post<Stamped<{ status: BillingTaxIdCheckStatus }>>(this.path('/tax-id-checks'), input));
    return data.status;
  }

  async quote(input: BillingQuoteInput): Promise<BillingQuote> {
    const data = await this.call(() => this.backend.post<Stamped<{ quote: BillingQuote }>>(this.path('/quotes'), input));
    return data.quote;
  }

  async subscribe(input: BillingSubscribeInput): Promise<BillingPayment> {
    const data = await this.call(() =>
      this.backend.post<Stamped<{ payment: BillingPayment }>>(this.path('/subscription'), input));
    return data.payment;
  }

  async changePlan(input: BillingPlanChangeInput): Promise<BillingPlanChange> {
    const data = await this.call(() =>
      this.backend.put<Stamped<BillingPlanChange>>(this.path('/subscription/plan'), input));
    return data.change === 'upgrade'
      ? { change: 'upgrade', payment: data.payment }
      : { change: 'downgrade', payment: null };
  }

  async scheduleCancellation(): Promise<BillingStatus> {
    const data = await this.call(() =>
      this.backend.post<Stamped<{ billing: BillingStatus }>>(this.path('/subscription/cancellation')));
    return data.billing;
  }

  async keepPlan(): Promise<BillingStatus> {
    const data = await this.call(() =>
      this.backend.delete<Stamped<{ billing: BillingStatus }>>(this.path('/subscription/scheduled-change')));
    return data.billing;
  }

  async buyCredits(input: BillingCreditPurchaseInput): Promise<BillingPayment> {
    const data = await this.call(() =>
      this.backend.post<Stamped<{ payment: BillingPayment }>>(this.path('/credit-purchases'), input));
    return data.payment;
  }

  async abandonPayment(input: { paymentId: string }): Promise<void> {
    await this.call(() => this.backend.delete<unknown>(this.path(`/payments/${encodeURIComponent(input.paymentId)}`)));
  }

  async createSetupIntent(): Promise<BillingSetupIntent> {
    const data = await this.call(() => this.backend.post<Stamped<BillingSetupIntent>>(this.path('/setup-intents')));
    return { clientSecret: data.clientSecret };
  }

  async setPaymentMethod(input: BillingPaymentMethodInput): Promise<BillingPaymentMethod> {
    const data = await this.call(() =>
      this.backend.put<Stamped<{ paymentMethod: BillingPaymentMethod }>>(this.path('/payment-method'), input));
    return data.paymentMethod;
  }

  async listInvoices(input: { limit: number; before: string }): Promise<BillingInvoicesPage> {
    const params = new URLSearchParams({ limit: String(input.limit) });
    if (input.before !== '') {
      params.set('before', input.before);
    }
    const data = await this.call(() =>
      this.backend.get<Stamped<BillingInvoicesPage>>(this.path(`/invoices?${params.toString()}`)));
    return { invoices: data.invoices, next: data.next };
  }

  async getInvoicePdfUrl(input: { invoiceId: string }): Promise<string> {
    const data = await this.call(() =>
      this.backend.get<Stamped<{ url: string }>>(this.path(`/invoices/${encodeURIComponent(input.invoiceId)}/pdf`)));
    return data.url;
  }

  private path(suffix: string): string {
    return `${HttpBillingRepository.BASE_PATH}${suffix}`;
  }

  private unstamp<T extends object>(data: Stamped<T>): T {
    const { apiVersion: _apiVersion, ...rest } = data;
    return rest as unknown as T;
  }

  private async call<T>(request: () => Promise<T>): Promise<T> {
    try {
      return await request();
    } catch (error) {
      throw toBillingFailure(error);
    }
  }
}

/** The error a failed billing request rejects with: see {@link HttpBillingRepository}. */
export function toBillingFailure(error: unknown): unknown {
  if (isMissingDeployStatusRoute(error)) {
    return new WaldeConfigurationError(BILLING_UNSUPPORTED_MESSAGE);
  }
  const details = (error as { details?: { statusCode?: unknown; response?: unknown } } | null)?.details;
  const statusCode = typeof details?.statusCode === 'number' ? details.statusCode : undefined;
  const text = errorText(details?.response);
  if (statusCode === 403) {
    const message = text !== undefined && NAMES_A_PERMISSION.test(text) ? text : BILLING_FORBIDDEN_MESSAGE;
    return new WaldeBillingError('forbidden', message, { statusCode, code: text ?? '' });
  }
  const match = text === undefined ? null : CODE_PATTERN.exec(text);
  if (match === null || text === undefined) {
    return error;
  }
  const reason = match[1] ?? '';
  if (!isWaldeBillingErrorReason(reason)) {
    return error;
  }
  const sentence = (match[2] ?? '').trim();
  return new WaldeBillingError(reason, sentence === '' ? text : sentence, { statusCode, code: `billing/${reason}`, ...boundsOf(details?.response) });
}

/** The numeric bounds an auto top-up refusal carries beside its code (spec-03), and the new due of `due-changed` (spec-04). */
const REFUSAL_BOUNDS = ['minimumThresholdMicroCredits', 'minimumEurcent', 'maximumEurcent', 'dueEurcent'] as const;

function boundsOf(response: unknown): Record<string, number> {
  const metadata = (response as { metadata?: Record<string, unknown> } | null | undefined)?.metadata ?? {};
  const bounds: Record<string, number> = {};
  for (const key of REFUSAL_BOUNDS) {
    const value = metadata[key];
    if (typeof value === 'number') bounds[key] = value;
  }
  return bounds;
}

function errorText(response: unknown): string | undefined {
  const value = (response as { metadata?: { error?: unknown } } | null | undefined)?.metadata?.error;
  return typeof value === 'string' ? value : undefined;
}
