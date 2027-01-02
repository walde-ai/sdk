import type { StripeConnection, StripeKeysInput, StripeOverview, StripeStage, StripeUseInput } from '@/sdk/domain/entities/stripe-connection';

/** The Stripe accounts of a tenant and the stages that use them (spec issues/2026-12-23-stripe-connector, spec-01). */
export interface StripeRepository {
  read(): Promise<StripeOverview>;
  connect(keys: StripeKeysInput): Promise<StripeConnection>;
  replaceKeys(input: StripeKeysInput & { readonly connectionId: string }): Promise<StripeConnection>;
  disconnect(input: { readonly connectionId: string }): Promise<void>;
  listStages(input: { readonly projectId: string }): Promise<StripeStage[]>;
  use(input: StripeUseInput & { readonly projectId: string; readonly stage: string }): Promise<StripeStage>;
  release(input: { readonly projectId: string; readonly stage: string }): Promise<void>;
}
