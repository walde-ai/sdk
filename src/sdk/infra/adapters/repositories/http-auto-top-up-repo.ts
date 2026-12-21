import type { AutoTopUp, AutoTopUpSettingsInput } from '@/sdk/domain/entities/auto-top-up';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import type { AutoTopUpRepository } from '@/sdk/domain/ports/out/auto-top-up-repository';

import { toBillingFailure } from './http-billing-repo';

/**
 * {@link AutoTopUpRepository} over `GET` and `PUT /v1/billing/auto-top-up`
 * (spec issues/2026-12-19-stripe-billing, spec-03). Both answer the
 * `2026-12-19` contract, whose stamp is dropped; refusals map as
 * {@link toBillingFailure} maps every billing route's.
 */
export class HttpAutoTopUpRepository implements AutoTopUpRepository {
  private static readonly PATH = '/v1/billing/auto-top-up';

  constructor(private readonly backend: BackendCommunication) {}

  async get(): Promise<AutoTopUp> {
    return this.call(() => this.backend.get<AutoTopUp & { apiVersion: string }>(HttpAutoTopUpRepository.PATH));
  }

  async set(input: AutoTopUpSettingsInput): Promise<AutoTopUp> {
    return this.call(() => this.backend.put<AutoTopUp & { apiVersion: string }>(HttpAutoTopUpRepository.PATH, input));
  }

  private async call(request: () => Promise<AutoTopUp & { apiVersion: string }>): Promise<AutoTopUp> {
    try {
      const data = await request();
      return { settings: data.settings, minimumThresholdMicroCredits: data.minimumThresholdMicroCredits, state: data.state };
    } catch (error) {
      throw toBillingFailure(error);
    }
  }
}
