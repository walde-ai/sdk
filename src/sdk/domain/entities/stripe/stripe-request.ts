/** A request of Stripe's client, without its key and the headers that are not passed on. */
export interface StripeRequest {
  readonly method: string;
  /** Without the query. */
  readonly path: string;
  /** Without the question mark; empty when there is none. */
  readonly query: string;
  /** Parameters in the encoding of a form; empty when there are none. */
  readonly body: string;
  /** Empty when the request has none. */
  readonly idempotencyKey: string;
  readonly stripeVersion: string;
}
