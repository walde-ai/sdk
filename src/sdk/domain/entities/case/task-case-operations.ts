import type { CaseOperation, Identified, OneCaseOperations, SiteCaseOperations } from './case-operations';
import type { StartExecutionOnNewCaseParams, StartExecutionParams } from './started-execution';
import type { CaseUser, WaldeCase } from './walde-case';
import type { WaldeCaseEvent } from './walde-case-event';
import type { WaldeCaseFile } from './walde-case-file';

/** The case that cloud code changed. A grant to change a case does not show what the case holds. */
export type CaseReference = Pick<WaldeCase, 'id' | 'reference'>;

/** A comment that cloud code wrote. */
export type PostedCaseComment = Pick<WaldeCaseEvent, 'id' | 'at'>;

/** A file that cloud code attached. */
export type AttachedCaseFile = Pick<WaldeCaseFile, 'id'>;

/** The run that cloud code started, with its case. */
export interface StartedTaskExecution {
  readonly executionId: string;
  /** Whether an earlier start with the same `requestId` began this run. */
  readonly repeated: boolean;
  readonly case: CaseReference;
}

interface OnBehalfOf {
  readonly onBehalfOf?: CaseUser;
}

/** An operation that changes something: it can name the person it is for, and answers less than to a person. */
type Change<Operation extends CaseOperation<object, unknown>, Answer> = CaseOperation<Operation['members'] & OnBehalfOf, Answer>;

/** The operations on the cases of the site that the platform offers to a task, by name. */
export interface TaskSiteCaseOperations extends Pick<SiteCaseOperations, 'list' | 'categories'> {
  readonly 'start-execution': CaseOperation<Identified<StartExecutionOnNewCaseParams> & OnBehalfOf, StartedTaskExecution>;
}

/** The operations on one case that the platform offers to a task, by name. */
export interface TaskOneCaseOperations extends Pick<OneCaseOperations, 'get' | 'events' | 'files' | 'open-file' | 'start-upload'> {
  readonly comment: Change<OneCaseOperations['comment'], PostedCaseComment>;
  readonly edit: Change<OneCaseOperations['edit'], CaseReference>;
  readonly 'attach-file': Change<OneCaseOperations['attach-file'], AttachedCaseFile>;
  readonly assign: Change<OneCaseOperations['assign'], CaseReference>;
  readonly 'set-status': Change<OneCaseOperations['set-status'], CaseReference>;
  readonly resolve: Change<OneCaseOperations['resolve'], CaseReference>;
  readonly reopen: Change<OneCaseOperations['reopen'], CaseReference>;
  readonly 'start-execution': CaseOperation<Identified<StartExecutionParams> & OnBehalfOf, StartedTaskExecution>;
  readonly pause: Change<OneCaseOperations['pause'], CaseReference>;
  readonly resume: Change<OneCaseOperations['resume'], CaseReference>;
  readonly cancel: Change<OneCaseOperations['cancel'], CaseReference>;
  readonly delete: CaseOperation<OnBehalfOf, CaseReference>;
}
