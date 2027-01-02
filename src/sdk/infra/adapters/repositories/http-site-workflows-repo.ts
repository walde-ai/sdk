import type { WorkflowOperations } from '@/sdk/domain/entities/workflow/workflow-operations';
import type { SiteWorkflowsRepository } from '@/sdk/domain/ports/out/site-workflows-repository';
import type { ApiClient } from '@/sdk/infra/adapters/api-client';
import { toCaseAdminError } from '@/sdk/infra/adapters/cases/to-case-admin-error';

/** `POST /v1/sites/{id}/workflows/operations`. */
export class HttpSiteWorkflowsRepository implements SiteWorkflowsRepository {
  constructor(private readonly apiClient: Pick<ApiClient, 'post'>) {}

  async run<Op extends keyof WorkflowOperations>(siteId: string, op: Op, members: WorkflowOperations[Op]['members']): Promise<WorkflowOperations[Op]['answer']> {
    try {
      return await this.apiClient.post<WorkflowOperations[Op]['answer']>(`/v1/sites/${encodeURIComponent(siteId)}/workflows/operations`, { ...members, op });
    } catch (error) {
      throw toCaseAdminError(error);
    }
  }
}
