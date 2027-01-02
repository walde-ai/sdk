import type { StripeAnswer } from '@/sdk/domain/entities/stripe/stripe-answer';
import type { StripeRequest } from '@/sdk/domain/entities/stripe/stripe-request';
import { withoutStripeSecrets } from '@/sdk/domain/entities/stripe/without-stripe-secrets';

export const STRIPE_ADDRESS = 'https://api.stripe.com';

/** As long as the platform waits, so a slow Stripe is the same here. */
const WAIT_MS = 25_000;

/** The headers that Stripe's client reads of an answer, and the time of Stripe. */
const PASSED_HEADERS: readonly string[] = [
  'date',
  'idempotency-key',
  'idempotent-replayed',
  'request-id',
  'retry-after',
  'stripe-rate-limited-reason',
  'stripe-should-retry',
  'stripe-version',
];

export interface StripeTestApiDependencies {
  readonly secretKey: string;
  readonly address: string;
  readonly fetchImpl: typeof fetch;
}

/** Stripe with the test key of the developer. It sends each request once and follows no redirect, because the request holds the key. */
export class StripeTestApi {
  constructor(private readonly dependencies: StripeTestApiDependencies) {}

  /** @returns null when Stripe did not answer in time */
  async send({ method, path, query, body, idempotencyKey, stripeVersion }: StripeRequest): Promise<StripeAnswer | null> {
    const { address, fetchImpl, secretKey } = this.dependencies;
    try {
      const response = await fetchImpl(`${address}${path}${query === '' ? '' : `?${query}`}`, {
        method,
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'User-Agent': 'walde-dev',
          ...(stripeVersion === '' ? {} : { 'Stripe-Version': stripeVersion }),
          ...(idempotencyKey === '' ? {} : { 'Idempotency-Key': idempotencyKey }),
          ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        },
        ...(method === 'POST' ? { body } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(WAIT_MS),
      });
      const text = await response.text();
      return {
        status: response.status,
        headers: Object.fromEntries(PASSED_HEADERS.flatMap((name) => {
          const value = response.headers.get(name);
          return value === null ? [] : [[name, value]];
        })),
        body: response.ok ? text : withoutStripeSecrets(text),
      };
    } catch {
      // The reason stays here, because the text of an error can repeat a header of the request.
      return null;
    }
  }

  async read({ path, query }: Pick<StripeRequest, 'path' | 'query'>): Promise<StripeAnswer | null> {
    return await this.send({ method: 'GET', path, query, body: '', idempotencyKey: '', stripeVersion: '' });
  }
}
