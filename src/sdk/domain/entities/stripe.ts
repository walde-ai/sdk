import { WaldeStripeGrant } from './grant/stripe-grant';
import { type WaldeStripeEvent, stripeEventDefinition } from './stripe-events';
import type { WaldeStripeEventType } from './walde-cloud-event';
import type { WaldeEventDefinition } from './walde-event';

/**
 * The Stripe account of a stage in the code of a project. With
 * `WaldeStripe.grant().write()` in its `permissions`, a task takes payments
 * through `this.cloud().stripe(Stripe)`, which is Stripe's own client. With
 * `WaldeTrigger.event('on-paid', WaldeStripe.event('checkout.session.completed'))`
 * it runs when Stripe tells of a payment.
 */
export abstract class WaldeStripe {
  /** An event of the stage's Stripe account, by the type that Stripe gives it. The SDK refuses to publish it. */
  static event(type: WaldeStripeEventType): WaldeEventDefinition<WaldeStripeEvent> {
    return stripeEventDefinition(type);
  }

  /** Start a grant of the stage's Stripe account: `WaldeStripe.grant().read().write()`. */
  static grant(): WaldeStripeGrant<never> {
    return new WaldeStripeGrant<never>([]);
  }
}
