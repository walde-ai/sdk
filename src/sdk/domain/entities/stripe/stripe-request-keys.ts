import type { StripeRequest } from './stripe-request';

/** Stripe's client writes this before a key that it made itself. */
const MADE_BY_THE_CLIENT = /^stripe-node-retry-/;

/** Only these change something, so Stripe reads the key of no other request. */
const METHOD_WITH_KEY = 'POST';

/** Whether Stripe does a request once however often it arrives. */
export function isSafeToRepeat({ method, idempotencyKey }: Pick<StripeRequest, 'method' | 'idempotencyKey'>): boolean {
  return method !== METHOD_WITH_KEY || idempotencyKey !== '';
}

/**
 * Whether a request needs a key of Walde when the platform can run its task
 * again: one that has none, or one of Stripe's client, which is random and
 * would let the second run pay a second time. A key that the code chose stays.
 */
export function needsKeyOfItsWork({ method, idempotencyKey }: Pick<StripeRequest, 'method' | 'idempotencyKey'>): boolean {
  return method === METHOD_WITH_KEY && (idempotencyKey === '' || MADE_BY_THE_CLIENT.test(idempotencyKey));
}

/**
 * The idempotency keys of one invocation. A key is made of what the request
 * asks for and of its place among the equal requests of the run, so a second
 * run finds the same keys again, and Stripe answers it with the first results.
 */
export class StripeRequestKeys {
  private readonly keys = new Map<string, string>();
  private readonly counts = new Map<string, number>();

  /**
   * @param clientKey the key of Stripe's client, which is the same when the client sends a request again; empty for none
   * @param alike the same for equal requests of the same work, and for no others
   */
  keyOf({ clientKey, alike }: { readonly clientKey: string; readonly alike: string }): string {
    const known = this.keys.get(clientKey);
    if (known !== undefined) {
      return known;
    }
    const count = (this.counts.get(alike) ?? 0) + 1;
    this.counts.set(alike, count);
    const key = `walde-${alike}-${count}`;
    if (clientKey !== '') {
      this.keys.set(clientKey, key);
    }
    return key;
  }
}
