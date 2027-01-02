import type { CasePageParams } from '@/sdk/domain/entities/case/case-operations';
import type { WaldeCasePage } from '@/sdk/domain/entities/case/walde-case-page';

import type { WaldeWorkflowVersionDefinition } from './walde-workflow-definition';
import type { WaldeWorkflowRun, WaldeWorkflowRunGroup } from './walde-workflow-run';
import type { WaldeStepFigures, WaldeWorkflowSummary, WaldeWorkflowVersionSummary } from './walde-workflow-summary';

/** Where a page starts, and how many entries it has at most: 1 to 20, 20 unless given. */
export type WorkflowPageParams = CasePageParams;

/** Names a version of a workflow. */
export interface WorkflowVersionParams {
  readonly version: number;
}

/** A page of runs has 1 to 100 entries, 20 unless given. */
export interface WorkflowRunsParams extends CasePageParams {
  readonly group: WaldeWorkflowRunGroup;
  /**
   * The number of a case, with or without `#`, or a part of its title, or the
   * whole address or number of the person from outside whom it is for. One
   * request looks at about 500 runs, so a page can be empty and still have a
   * `nextCursor`.
   */
  readonly search?: string;
}

interface Named {
  readonly workflow: string;
}

interface Operation<Members extends object, Answer> {
  readonly members: Members;
  readonly answer: Answer;
}

/** Every operation of the workflow API, with what it takes and what it answers. */
export interface WorkflowOperations {
  readonly list: Operation<WorkflowPageParams, WaldeCasePage<WaldeWorkflowSummary>>;
  readonly get: Operation<Named, WaldeWorkflowSummary>;
  readonly versions: Operation<Named & WorkflowPageParams, WaldeCasePage<WaldeWorkflowVersionSummary>>;
  readonly definition: Operation<Named & WorkflowVersionParams, WaldeWorkflowVersionDefinition>;
  readonly 'step-figures': Operation<Named & WorkflowVersionParams, { readonly steps: readonly WaldeStepFigures[] }>;
  readonly runs: Operation<Named & WorkflowRunsParams, WaldeCasePage<WaldeWorkflowRun>>;
  readonly run: Operation<{ readonly execution: string }, WaldeWorkflowRun>;
}
