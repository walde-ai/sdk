import type { CaseAddress } from '@/sdk/domain/entities/case/case-address';
import type { OneCaseOperations, SiteCaseOperations } from '@/sdk/domain/entities/case/case-operations';
import type { CaseAdminRepository } from '@/sdk/domain/ports/out/case-admin-repository';
import type { ApiClient } from '@/sdk/infra/adapters/api-client';
import { toCaseAdminError } from '@/sdk/infra/adapters/cases/to-case-admin-error';

/** Where the operations on the cases of a site are. */
function casesOfSite(siteId: string): string {
  return `/v1/sites/${encodeURIComponent(siteId)}/cases`;
}

/** The case API over HTTP: `POST /v1/sites/{id}/cases/operations` and `POST /v1/sites/{id}/cases/{case}/operations`. */
export class HttpCaseAdminRepository implements CaseAdminRepository {
  constructor(
    private readonly apiClient: Pick<ApiClient, 'post'>,
    /** The path in front of `/operations`. `walde dev` has another one for its own cases. */
    private readonly casesPathOf: (siteId: string) => string = casesOfSite,
  ) {}

  onSite<Op extends keyof SiteCaseOperations>(
    siteId: string,
    op: Op,
    members: SiteCaseOperations[Op]['members'],
  ): Promise<SiteCaseOperations[Op]['answer']> {
    return this.post(`${this.casesPathOf(siteId)}/operations`, { ...members, op });
  }

  onCase<Op extends keyof OneCaseOperations>(
    address: CaseAddress,
    op: Op,
    members: OneCaseOperations[Op]['members'],
  ): Promise<OneCaseOperations[Op]['answer']> {
    const { siteId, case: named } = address;
    return this.post(`${this.casesPathOf(siteId)}/${encodeURIComponent(named)}/operations`, { ...members, op });
  }

  private async post<Answer>(path: string, body: Record<string, unknown>): Promise<Answer> {
    try {
      return await this.apiClient.post<Answer>(path, body);
    } catch (error) {
      throw toCaseAdminError(error);
    }
  }
}
