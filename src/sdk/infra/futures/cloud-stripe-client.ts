import { KEY_IN_THE_CLIENT } from '@/sdk/domain/entities/stripe/call-of-stripe-client';
import { WaldeUsageError } from '@/sdk/domain/errors';
import type { SendStripeRequest } from '@/sdk/domain/interactors/stripe/send-stripe-request';
import type { WaldeStripeClass } from '@/sdk/domain/ports/in/cloud-stripe-operations';
import { stripeFetch } from '@/sdk/infra/adapters/stripe-fetch';

/**
 * The client of the package `stripe`, whose requests go through Walde. It has
 * no key, and it sends Stripe no measurements of its own.
 *
 * @throws WaldeUsageError when it is given something else than the class
 */
export function cloudStripeClient<TClient>(stripeClass: WaldeStripeClass<TClient>, requests: Pick<SendStripeRequest, 'execute'>): TClient {
  if (typeof stripeClass !== 'function' || typeof stripeClass.createFetchHttpClient !== 'function') {
    throw new WaldeUsageError("stripe() needs the class of the package stripe: import Stripe from 'stripe', and call this.cloud().stripe(Stripe).");
  }
  const send = stripeFetch(async (call) => await requests.execute(call));
  const config = { httpClient: stripeClass.createFetchHttpClient(send as never), telemetry: false };
  return new stripeClass(KEY_IN_THE_CLIENT, config as never);
}
