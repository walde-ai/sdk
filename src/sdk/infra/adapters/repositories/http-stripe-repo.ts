import type { StripeConnection, StripeKeysInput, StripeOverview, StripeStage, StripeUseInput } from '@/sdk/domain/entities/stripe-connection';
import { WaldeConfigurationError, WaldeStripeError, isWaldeStripeErrorReason } from '@/sdk/domain/errors';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import type { StripeRepository } from '@/sdk/domain/ports/out/stripe-repository';

import { readIntegrationRefusal } from './integration-refusal';
import { isMissingDeployStatusRoute } from './writer-api-cloud-api-deploy-status-repo';

/** The message of a Stripe call on a platform without the routes. */
export const STRIPE_UNSUPPORTED_MESSAGE = 'This platform version has no Stripe accounts.';

const CONNECTIONS_PATH = '/v1/stripe/connections';

interface StageAddress {
  readonly projectId: string;
  readonly stage: string;
}

/**
 * {@link StripeRepository} over the Walde API (spec
 * issues/2026-12-23-stripe-connector, spec-01). A refusal with a known
 * `stripe/<reason>` becomes a `WaldeStripeError`, a platform without the
 * routes a `WaldeConfigurationError`, and every other failure stays as it is.
 */
export class HttpStripeRepository implements StripeRepository {
  constructor(private readonly backend: BackendCommunication) {}

  async read(): Promise<StripeOverview> {
    const { connections, signIn, usableInCode } = await this.call(() => this.backend.get<StripeOverview>(CONNECTIONS_PATH));
    return { connections, signIn, usableInCode };
  }

  async connect({ secretKey, publishableKey }: StripeKeysInput): Promise<StripeConnection> {
    return (await this.call(() => this.backend.post<{ connection: StripeConnection }>(CONNECTIONS_PATH, { secretKey, publishableKey }))).connection;
  }

  async replaceKeys({ connectionId, secretKey, publishableKey }: StripeKeysInput & { readonly connectionId: string }): Promise<StripeConnection> {
    const path = `${this.connectionPath(connectionId)}/keys`;
    return (await this.call(() => this.backend.put<{ connection: StripeConnection }>(path, { secretKey, publishableKey }))).connection;
  }

  async disconnect({ connectionId }: { readonly connectionId: string }): Promise<void> {
    await this.call(() => this.backend.delete<unknown>(this.connectionPath(connectionId)));
  }

  async listStages({ projectId }: { readonly projectId: string }): Promise<StripeStage[]> {
    return (await this.call(() => this.backend.get<{ stages: StripeStage[] }>(`/v1/projects/${encodeURIComponent(projectId)}/stripe`))).stages;
  }

  async use({ connectionId, live, ...stage }: StripeUseInput & StageAddress): Promise<StripeStage> {
    return (await this.call(() => this.backend.put<{ stage: StripeStage }>(this.stagePath(stage), { connectionId, live }))).stage;
  }

  async release(stage: StageAddress): Promise<void> {
    await this.call(() => this.backend.delete<unknown>(this.stagePath(stage)));
  }

  private connectionPath(connectionId: string): string {
    return `${CONNECTIONS_PATH}/${encodeURIComponent(connectionId)}`;
  }

  private stagePath({ projectId, stage }: StageAddress): string {
    return `/v1/projects/${encodeURIComponent(projectId)}/stages/${encodeURIComponent(stage)}/stripe`;
  }

  private async call<T>(request: () => Promise<T>): Promise<T> {
    try {
      return await request();
    } catch (error) {
      if (isMissingDeployStatusRoute(error)) throw new WaldeConfigurationError(STRIPE_UNSUPPORTED_MESSAGE);
      const refusal = readIntegrationRefusal(error, 'stripe');
      if (refusal === null || !isWaldeStripeErrorReason(refusal.reason)) throw error;
      throw new WaldeStripeError(refusal.reason, refusal.message, { ...refusal.details });
    }
  }
}
