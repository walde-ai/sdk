import { stripeNotAvailable } from '@/sdk/domain/entities/stripe-not-available';
import type { IStripeGateway, IStripeGatewayFactory, StripeInvocation } from '@/sdk/domain/ports/out/stripe-gateway';

import type { DeployedTaskAccess } from './deployed-task-access';
import { HttpStripeGateway } from './http-stripe-gateway';

/** The Stripe account of the stage for a deployed task. */
export class DeployedStripeGatewayFactory implements IStripeGatewayFactory {
  constructor(private readonly access: Pick<DeployedTaskAccess, 'forCalls'>) {}

  create(invocation: StripeInvocation): IStripeGateway {
    return new HttpStripeGateway(this.access.forCalls({ what: 'Stripe', notHere: stripeNotAvailable }), invocation);
  }
}
