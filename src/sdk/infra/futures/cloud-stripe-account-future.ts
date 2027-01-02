import { Future, Result, err, ok } from '@/std';
import { toWaldeError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { DescribeStripeAccountOfStage } from '@/sdk/domain/interactors/stripe/describe-stripe-account-of-stage';
import type { WaldeCloudStripeAccountOperations } from '@/sdk/domain/ports/in/cloud-stripe-operations';
import type { WaldeStripeAccountDetails } from '@/sdk/domain/ports/out/stripe-gateway';

/** `this.cloud().stripeAccount()`: which Stripe account the stage uses. */
export class CloudStripeAccountFuture implements WaldeCloudStripeAccountOperations {
  constructor(private readonly account: Pick<DescribeStripeAccountOfStage, 'execute'>) {}

  get(): CloudStripeAccountGetFuture {
    return new CloudStripeAccountGetFuture(this.account);
  }
}

/** The end of the chain, which asks the platform each time it is resolved. Never mediated. */
export class CloudStripeAccountGetFuture extends Future<WaldeStripeAccountDetails, undefined> {
  constructor(private readonly account: Pick<DescribeStripeAccountOfStage, 'execute'>) {
    super({ parent: undefined });
  }

  async resolve(): Promise<Result<WaldeStripeAccountDetails, WaldeError>> {
    try {
      return ok(await this.account.execute());
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
