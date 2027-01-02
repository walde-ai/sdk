import { Future, Result } from '@/std';
import type { WaldeCasePage } from '@/sdk/domain/entities/case/walde-case-page';
import type { WaldeWorkflowRun } from '@/sdk/domain/entities/workflow/walde-workflow-run';
import type { WaldeWorkflowSummary } from '@/sdk/domain/entities/workflow/walde-workflow-summary';
import type { WorkflowPageParams } from '@/sdk/domain/entities/workflow/workflow-operations';
import { WaldeUsageError } from '@/sdk/domain/errors';
import type { SiteWorkflowsRepository } from '@/sdk/domain/ports/out/site-workflows-repository';
import { CaseOperationFuture } from './case-operation-future';

/** `site({ id }).workflows()`: the workflows of the site, and a run by its id. A refusal resolves to a `WaldeWorkflowError`. Never mediated. */
export class SiteWorkflowsFuture extends Future<never, never> {
  constructor(private readonly repository: SiteWorkflowsRepository, private readonly siteId: string) {
    super({ parent: undefined as never });
  }

  /**
   * The workflows of the project by name, and after them the retired ones
   * that have runs. Read on until `nextCursor` is empty.
   *
   * @example
   * ```typescript
   * const { items } = (await admin.site({ id }).workflows().list().resolve()).unwrap();
   * ```
   */
  list(params: WorkflowPageParams = {}): CaseOperationFuture<WaldeCasePage<WaldeWorkflowSummary>> {
    return new CaseOperationFuture(() => this.repository.run(this.siteId, 'list', params));
  }

  /** One run of any workflow of the site, with its case. */
  run({ executionId }: { readonly executionId: string }): CaseOperationFuture<WaldeWorkflowRun> {
    return new CaseOperationFuture(() => this.repository.run(this.siteId, 'run', { execution: executionId }));
  }

  async resolve(): Promise<Result<never, never>> {
    throw new WaldeUsageError('SiteWorkflowsFuture is a navigation future and cannot be resolved directly. Call .list() or .run({ executionId }).');
  }
}
