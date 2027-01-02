import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { WaldeStripeAccountDetails } from '@/sdk/domain/ports/out/stripe-gateway';

/**
 * The class `Stripe` of the package `stripe`, in the version that the project
 * installed. The SDK does not depend on the package.
 */
export interface WaldeStripeClass<TClient> {
  new (key: string, config: never): TClient;
  createFetchHttpClient(fetchFunction?: never): unknown;
}

/** One operation on the account: resolve it to run it. */
export interface WaldeStripeResolvable<T> {
  resolve(): Promise<Result<T, WaldeError>>;
}

/** `this.cloud().stripeAccount()`: which account the stage uses. */
export interface WaldeCloudStripeAccountOperations {
  /** The id of the account, its mode, and the key that payment fields in a page need. */
  get(): WaldeStripeResolvable<WaldeStripeAccountDetails>;
}
