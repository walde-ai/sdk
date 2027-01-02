/**
 * Compile-time pins of Stripe in the code of a task (issue #2090): the client
 * has the type of the package that the project installed, a task without a
 * grant gets none, and a task subscribes to the events of the catalog alone.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import Stripe from 'stripe';

import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';

import type { EventTriggerSource, WaldeCloud, WaldeStripeAccountDetails, WaldeStripeEvent } from '../../../../browser';
import { WaldeApi, WaldeCases, WaldeInput, WaldeStripe, WaldeTask, WaldeTrigger } from '../../../../browser';

const WritesOnStripe = WaldeStripe.grant().write();

export class CreateCheckout extends WaldeApi<undefined, { url: string }> {
  readonly inputSchema = WaldeInput.none();
  readonly permissions = [WaldeStripe.grant().read().write()] as const;

  async handler(): Promise<{ url: string }> {
    const stripe: Stripe = this.cloud().stripe(Stripe);
    const session: Stripe.Checkout.Session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{ price: 'price_1', quantity: 1 }],
      success_url: `${this.context.site.url}/thanks`,
    });
    // @ts-expect-error the address is a text
    await stripe.checkout.sessions.create({ mode: 'payment', success_url: 7 });
    // @ts-expect-error stripe() takes the class of the package
    this.cloud().stripe({});
    const account: Result<WaldeStripeAccountDetails, WaldeError> = await this.cloud().stripeAccount().get().resolve();
    void account;
    await rename(this.cloud(), 'cus_1');
    return { url: session.url! };
  }
}

/** A helper names the grant that it needs. */
async function rename(cloud: WaldeCloud<[typeof WritesOnStripe]>, customer: string): Promise<void> {
  await cloud.stripe(Stripe).customers.update(customer, { name: 'Ada' });
}

export class WritesAlone extends WaldeApi<undefined, void> {
  readonly inputSchema = WaldeInput.none();
  readonly permissions = [WritesOnStripe] as const;

  async handler(): Promise<void> {
    // @ts-expect-error missing permission: add .grant().read() for this Stripe account to readonly permissions
    await this.cloud().stripeAccount().get().resolve();
  }
}

export class ForgottenGrant extends WaldeApi<undefined, void> {
  readonly inputSchema = WaldeInput.none();
  readonly permissions = [WaldeCases.grant().read()] as const;

  async handler(): Promise<void> {
    // @ts-expect-error missing permission: add WaldeStripe.grant() to readonly permissions
    this.cloud().stripe(Stripe);
    // @ts-expect-error a helper that writes needs the grant
    await rename(this.cloud(), 'cus_1');
  }
}

const Paid = WaldeStripe.event('checkout.session.completed');
// @ts-expect-error a payout is not in the catalog
WaldeStripe.event('payout.paid');

export class FulfilOrder extends WaldeTask<WaldeStripeEvent, void, EventTriggerSource<WaldeStripeEvent>> {
  readonly inputSchema = Paid.payload;
  readonly triggers = [WaldeTrigger.event('on-paid', Paid), WaldeTrigger.event('on-paid-later', WaldeStripe.event('checkout.session.async_payment_succeeded'))];
  readonly permissions = [WaldeStripe.grant().read()] as const;

  async handler(event: WaldeStripeEvent): Promise<void> {
    // @ts-expect-error the event does not hold the object
    void event.object;
    const session: Stripe.Checkout.Session = await this.cloud().stripe(Stripe).checkout.sessions.retrieve(event.objectId, { expand: ['line_items'] });
    void session.payment_status;
  }
}
