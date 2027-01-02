import type { StripeRequest } from './stripe-request';

/**
 * What Stripe's client gets as its key. The key of the account stays with the
 * platform, so no code of a project can read it.
 */
export const KEY_IN_THE_CLIENT = 'held-by-walde';

const HOST_OF_STRIPE = 'https://api.stripe.com';

/** With one of these a request reaches another account than the one of the stage. */
const HEADERS_OF_OTHER_ACCOUNTS: readonly string[] = ['stripe-account', 'stripe-context'];

/** A request as Stripe's client hands it over. */
export interface StripeClientCall {
  readonly url: string;
  readonly method: string;
  /** By their names in lower case. */
  readonly headers: Readonly<Record<string, string>>;
  /** Null when the request holds something else than text, such as a file. */
  readonly body: string | null;
}

export type StripeClientCallReading =
  | { readonly kind: 'request'; readonly request: StripeRequest }
  | { readonly kind: 'refused'; readonly message: string };

/** The part of a call that the platform passes on, or why it passes on nothing. */
export function readStripeClientCall({ url, method, headers, body }: StripeClientCall): StripeClientCallReading {
  const { origin, pathname, search } = new URL(url);
  if (origin !== HOST_OF_STRIPE || body === null) {
    return refused('Walde sends requests to api.stripe.com alone, and no files.');
  }
  if (HEADERS_OF_OTHER_ACCOUNTS.some((name) => (headers[name] ?? '') !== '')) {
    return refused('Walde sends requests to the Stripe account of the stage alone, so stripeAccount and stripeContext are not supported.');
  }
  if (headers.authorization !== `Bearer ${KEY_IN_THE_CLIENT}`) {
    return refused('Walde adds the key of the Stripe account itself, so a request cannot bring its own. Leave out apiKey.');
  }
  return {
    kind: 'request',
    request: {
      method: method.toUpperCase(),
      path: pathname,
      query: search.replace(/^\?/, ''),
      body,
      idempotencyKey: headers['idempotency-key'] ?? '',
      stripeVersion: headers['stripe-version'] ?? '',
    },
  };
}

function refused(message: string): StripeClientCallReading {
  return { kind: 'refused', message };
}
