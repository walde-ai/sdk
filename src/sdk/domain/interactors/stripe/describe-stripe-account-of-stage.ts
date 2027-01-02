import { WaldeStripeAccount } from '@/sdk/domain/entities/grant/stripe-grant';
import { WaldeStripeAccessError } from '@/sdk/domain/errors';
import type { WaldeStripeAccountDetails } from '@/sdk/domain/ports/out/stripe-gateway';
import type { StripeOperationDependencies } from './send-stripe-request';

const OPERATION = 'stripeAccount().get';

/** Which Stripe account the stage of a handler uses. The grant is checked here too, because the push does not check the types of a project. */
export class DescribeStripeAccountOfStage {
  constructor(private readonly dependencies: Omit<StripeOperationDependencies, 'digestOf'>) {}

  /** @throws WaldeStripeAccessError without the grant `read`, and what the gateway throws */
  async execute(): Promise<WaldeStripeAccountDetails> {
    const { grants, gateways, invocation } = this.dependencies;
    if (!grants.covers(WaldeStripeAccount, 'read')) {
      const { handlerName: handler } = grants;
      throw new WaldeStripeAccessError(
        `The handler ${handler} does not grant read on Stripe, which ${OPERATION} needs. Add WaldeStripe.grant().read() to its readonly permissions.`,
        { handler, operation: OPERATION },
      );
    }
    return await gateways().create({ task: invocation().task }).account();
  }
}
