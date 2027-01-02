import { Future, Result } from '@/std';
import type { WaldeCasePage } from '@/sdk/domain/entities/case/walde-case-page';
import type { WaldeWorkflowVersionDefinition } from '@/sdk/domain/entities/workflow/walde-workflow-definition';
import type { WaldeWorkflowRun } from '@/sdk/domain/entities/workflow/walde-workflow-run';
import type { WaldeStepFigures, WaldeWorkflowSummary, WaldeWorkflowVersionSummary } from '@/sdk/domain/entities/workflow/walde-workflow-summary';
import type { WorkflowPageParams, WorkflowRunsParams, WorkflowVersionParams } from '@/sdk/domain/entities/workflow/workflow-operations';
import { WaldeUsageError } from '@/sdk/domain/errors';
import type { SiteWorkflowsRepository } from '@/sdk/domain/ports/out/site-workflows-repository';
import { CaseOperationFuture } from './case-operation-future';

/** The site, and the workflow by its name in the project. */
export interface SiteWorkflowPlace {
  readonly siteId: string;
  readonly workflow: string;
}

/**
 * `site({ id }).workflow({ name })`: one workflow, its versions, its runs and
 * what they cost. A refusal resolves to a `WaldeWorkflowError`. Never mediated.
 */
export class SiteWorkflowFuture extends Future<never, never> {
  constructor(private readonly repository: SiteWorkflowsRepository, private readonly place: SiteWorkflowPlace) {
    super({ parent: undefined as never });
  }

  get(): CaseOperationFuture<WaldeWorkflowSummary> {
    const { siteId, workflow } = this.place;
    return new CaseOperationFuture(() => this.repository.run(siteId, 'get', { workflow }));
  }

  /** The newest first, each with what it changed. Read on until `nextCursor` is empty. */
  versions(params: WorkflowPageParams = {}): CaseOperationFuture<WaldeCasePage<WaldeWorkflowVersionSummary>> {
    const { siteId, workflow } = this.place;
    return new CaseOperationFuture(() => this.repository.run(siteId, 'versions', { ...params, workflow }));
  }

  /** What a version does, step by step. It never changes, so an answer can be kept. */
  definition({ version }: WorkflowVersionParams): CaseOperationFuture<WaldeWorkflowVersionDefinition> {
    const { siteId, workflow } = this.place;
    return new CaseOperationFuture(() => this.repository.run(siteId, 'definition', { workflow, version }));
  }

  /** What each step costs and how long it takes. A step that fewer than 10 of the latest runs reached is not in the list. */
  stepFigures({ version }: WorkflowVersionParams): CaseOperationFuture<readonly WaldeStepFigures[]> {
    const { siteId, workflow } = this.place;
    return new CaseOperationFuture(async () => (await this.repository.run(siteId, 'step-figures', { workflow, version })).steps);
  }

  /**
   * The runs of a group, the latest first. Read on until `nextCursor` is empty.
   *
   * @example
   * ```typescript
   * const runs = await admin.site({ id }).workflow({ name: 'handle-request' }).runs({ group: 'escalated' }).resolve();
   * ```
   */
  runs(params: WorkflowRunsParams): CaseOperationFuture<WaldeCasePage<WaldeWorkflowRun>> {
    const { siteId, workflow } = this.place;
    return new CaseOperationFuture(() => this.repository.run(siteId, 'runs', { ...params, workflow }));
  }

  async resolve(): Promise<Result<never, never>> {
    throw new WaldeUsageError('SiteWorkflowFuture is a navigation future and cannot be resolved directly. Call .get(), .versions(), .definition({ version }), .stepFigures({ version }) or .runs({ group }).');
  }
}
