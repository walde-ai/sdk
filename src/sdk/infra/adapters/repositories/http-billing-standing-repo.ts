import type {
  AgentAvailability,
  BillingSettlementPayment,
  BillingSettlementPreview,
  BillingStanding,
} from '@/sdk/domain/entities/billing-standing';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import type { BillingStandingRepository } from '@/sdk/domain/ports/out/billing-standing-repository';

import { toBillingFailure } from './http-billing-repo';

type Stamped<T> = T & { apiVersion?: string };

function unstamped<T extends object>(data: Stamped<T>): T {
  const { apiVersion: _apiVersion, ...rest } = data;
  return rest as T;
}

/**
 * {@link BillingStandingRepository} over `GET /v1/billing/standing`,
 * `POST /v1/billing/settle`, and `GET /v1/agents/availability` (spec
 * issues/2026-12-19-stripe-billing, spec-04). Every answer drops the
 * `2026-12-19` stamp; refusals map as {@link toBillingFailure} maps every
 * billing route's (`due-changed` keeps `dueEurcent` in its details).
 */
export class HttpBillingStandingRepository implements BillingStandingRepository {
  constructor(private readonly backend: BackendCommunication) {}

  async standing(): Promise<BillingStanding> {
    return this.call(() => this.backend.get<Stamped<BillingStanding>>('/v1/billing/standing'));
  }

  async settlePreview(): Promise<BillingSettlementPreview> {
    return this.call(() => this.backend.post<Stamped<BillingSettlementPreview>>('/v1/billing/settle', { op: 'preview' }));
  }

  async settlePay(input: { readonly dueEurcent: number }): Promise<BillingSettlementPayment> {
    return this.call(() => this.backend.post<Stamped<BillingSettlementPayment>>('/v1/billing/settle', { op: 'pay', dueEurcent: input.dueEurcent }));
  }

  async agentAvailability(): Promise<AgentAvailability> {
    return this.call(() => this.backend.get<Stamped<AgentAvailability>>('/v1/agents/availability'));
  }

  private async call<T extends object>(request: () => Promise<Stamped<T>>): Promise<T> {
    try {
      return unstamped(await request());
    } catch (error) {
      throw toBillingFailure(error);
    }
  }
}
