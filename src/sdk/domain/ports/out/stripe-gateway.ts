import type { StripeAnswer } from '@/sdk/domain/entities/stripe/stripe-answer';
import type { StripeRequest } from '@/sdk/domain/entities/stripe/stripe-request';

/** The invocation that calls, as the platform is told. */
export interface StripeInvocation {
  /** The name of the task whose code runs. */
  readonly task: string;
}

/** The Stripe account that the stage uses. The publishable key belongs into a page, and is no secret. */
export interface WaldeStripeAccountDetails {
  readonly accountId: string;
  readonly mode: 'test' | 'live';
  readonly publishableKey: string;
}

/** The Stripe account of the stage, for the code of a handler. */
export interface IStripeGateway {
  /** Sends one request once. A refusal of Walde has the shape of one of Stripe, so this rejects for nothing that the platform answers. */
  send(request: StripeRequest): Promise<StripeAnswer>;
  /**
   * @throws WaldeStripeError for a refusal
   * @throws WaldeStripeAccessError when the last push of the task had no grant
   * @throws WaldeSystemError when the platform cannot be reached
   */
  account(): Promise<WaldeStripeAccountDetails>;
}

export interface IStripeGatewayFactory {
  /** @throws WaldeUsageError where there is no account, such as outside a deployed task */
  create(invocation: StripeInvocation): IStripeGateway;
}
