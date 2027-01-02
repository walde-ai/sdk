import type { WorkflowOperations } from '@/sdk/domain/entities/workflow/workflow-operations';

/**
 * What the platform knows about the workflows of a site and their runs.
 * Implementations throw `WaldeWorkflowError` for a refusal under `workflow/`,
 * and the admin client's error for any other failure.
 */
export interface SiteWorkflowsRepository {
  run<Op extends keyof WorkflowOperations>(siteId: string, op: Op, members: WorkflowOperations[Op]['members']): Promise<WorkflowOperations[Op]['answer']>;
}
