import type { StripeAnswer } from '@/sdk/domain/entities/stripe/stripe-answer';
import type { StripeClientCall } from '@/sdk/domain/entities/stripe/call-of-stripe-client';

/**
 * The function that Stripe's client sends every request with. It leaves the
 * client's signal alone: the signal means that the time of the client is
 * over, while the request may be on its way, and Walde answers within its own
 * limit.
 */
export function stripeFetch(send: (call: StripeClientCall) => Promise<StripeAnswer>): typeof fetch {
  return async (input, init) => {
    const { method = 'GET', headers: given, body: sent = '' } = init ?? {};
    const { status, headers, body } = await send({
      url: input instanceof Request ? input.url : String(input),
      method,
      headers: Object.fromEntries(new Headers(given)),
      body: textOf(sent),
    });
    return new Response(body === '' ? null : body, { status, headers });
  };
}

function textOf(body: unknown): string | null {
  if (body === null) {
    return '';
  }
  return typeof body === 'string' ? body : null;
}
