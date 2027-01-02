import type { StripeCapability } from '../stripe/supported-stripe-requests';
import type { WaldeGrantKind } from './grant-kinds';
import { WaldeGrant } from './walde-grant';

/** The grant kind string for the Stripe account of a stage. The platform has the same names (`packages/api/src/domain/entities/stripe-connector/stripe-grant.ts`). */
export const STRIPE_GRANT_KIND_NAME = 'stripe' as const;

/** The name of the one resource of the kind: a stage has one account at most. */
export const STRIPE_GRANT_RESOURCE_NAME = 'default' as const;

/** What a task may do with the Stripe account of its stage. No capability includes another. */
export type WaldeStripeCapability = StripeCapability;

export const STRIPE_CAPABILITIES: readonly WaldeStripeCapability[] = Object.freeze(['read', 'write', 'refund'] as const);

/** What a grant of this kind is over: the Stripe account that the stage uses. */
export abstract class WaldeStripeAccount {}

/** A frozen grant over the Stripe account of the stage, built through `WaldeStripe.grant()`. */
export class WaldeStripeGrant<TCapability extends WaldeStripeCapability> extends WaldeGrant<typeof STRIPE_GRANT_KIND_NAME, typeof WaldeStripeAccount, TCapability> {
  constructor(capabilities: readonly TCapability[]) {
    super(STRIPE_GRANT_KIND_NAME, WaldeStripeAccount, [...new Set(capabilities)]);
    Object.freeze(this);
  }

  /** Reads payments, customers, products, prices, subscriptions, invoices, refunds, charges, disputes and balance transactions. */
  read(): WaldeStripeGrant<TCapability | 'read'> {
    return new WaldeStripeGrant<TCapability | 'read'>([...this.capabilities, 'read']);
  }

  /** Takes payments, and creates and changes customers, products, prices, subscriptions and invoices. */
  write(): WaldeStripeGrant<TCapability | 'write'> {
    return new WaldeStripeGrant<TCapability | 'write'>([...this.capabilities, 'write']);
  }

  /** Sends money back: refunds, credit notes, and the cancellation of a payment. */
  refund(): WaldeStripeGrant<TCapability | 'refund'> {
    return new WaldeStripeGrant<TCapability | 'refund'>([...this.capabilities, 'refund']);
  }
}

/** Registry entry for the `stripe` grant kind. */
export const STRIPE_GRANT_KIND: WaldeGrantKind = Object.freeze({
  kind: STRIPE_GRANT_KIND_NAME,
  capabilities: STRIPE_CAPABILITIES,
  isResource: (value: unknown): boolean => value === WaldeStripeAccount,
  resourceName: (): string => STRIPE_GRANT_RESOURCE_NAME,
  noun: 'Stripe account',
  grantedBy: 'WaldeStripe',
});
