import type { WaldeCasePage } from '@/sdk/domain/entities/case/walde-case-page';
import type { SiteVersion, SiteVersionBlockParams, SiteVersionListParams, SiteVersionRef } from '@/sdk/domain/entities/case/site-version';
import type { SiteVersionsRepository } from '@/sdk/domain/ports/out/site-versions-repository';
import type { ApiClient } from '@/sdk/infra/adapters/api-client';
import { toCaseAdminError } from '@/sdk/infra/adapters/cases/to-case-admin-error';

/** `POST /v1/sites/{id}/versions/operations`. */
export class HttpSiteVersionsRepository implements SiteVersionsRepository {
  constructor(private readonly apiClient: Pick<ApiClient, 'post'>) {}

  list(siteId: string, params: SiteVersionListParams): Promise<WaldeCasePage<SiteVersion>> {
    return this.post(siteId, { ...params, op: 'list' });
  }

  block(siteId: string, { kind, name, version, reason }: SiteVersionBlockParams): Promise<SiteVersion> {
    return this.post(siteId, { op: 'block', kind, name, version, reason });
  }

  unblock(siteId: string, { kind, name, version }: SiteVersionRef): Promise<SiteVersion> {
    return this.post(siteId, { op: 'unblock', kind, name, version });
  }

  private async post<Answer>(siteId: string, body: Record<string, unknown>): Promise<Answer> {
    try {
      return await this.apiClient.post<Answer>(`/v1/sites/${encodeURIComponent(siteId)}/versions/operations`, body);
    } catch (error) {
      throw toCaseAdminError(error);
    }
  }
}
