import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type {
  CaseCommentParams,
  CaseDetailChange,
  CaseEventsParams,
  CaseListParams,
  CasePauseParams,
  CaseResolutionParams,
  CaseRunParams,
  CaseStatusParams,
} from '@/sdk/domain/entities/case/case-operations';
import type { CasePoolUser, CloudCaseUser } from '@/sdk/domain/entities/case/signed-in-case-user';
import type { StartExecutionOnNewCaseParams, StartExecutionParams } from '@/sdk/domain/entities/case/started-execution';
import type {
  AttachedCaseFile,
  CaseReference,
  PostedCaseComment,
  StartedTaskExecution,
} from '@/sdk/domain/entities/case/task-case-operations';
import type { OpenedCaseFile, WaldeCaseFile } from '@/sdk/domain/entities/case/walde-case-file';
import type { WaldeCaseEventPage, WaldeCasePage } from '@/sdk/domain/entities/case/walde-case-page';
import type { WaldeCloudCase } from '@/sdk/domain/entities/grant/walde-cloud-case';

/** One operation on the cases of the site: resolve it to run it. */
export interface WaldeCaseResolvable<T> {
  resolve(): Promise<Result<T, WaldeError>>;
}

/** Every change of a case can say whom it is made for. */
export interface CaseChangeOptions {
  /**
   * The user of a pool who asked, such as `this.user()`. The log of the case
   * names the task as the author and this user beside it. The platform
   * checks the pool, and takes the task's word for the user.
   */
  readonly onBehalfOf?: CasePoolUser;
}

/** The filters of `cases().list`. One that is given as `undefined` is refused, because its absence would show more cases. */
export interface CloudCaseListParams extends Omit<CaseListParams, 'assignee' | 'requester'> {
  readonly assignee?: CloudCaseUser;
  readonly requester?: CloudCaseUser | { readonly external: string };
}

/** A start that opens a case. Without a requester, the case is for the user in `onBehalfOf`. */
export interface CloudStartExecutionOnNewCaseParams extends Omit<StartExecutionOnNewCaseParams, 'requester'>, CaseChangeOptions {
  /** Who asked: a user, or a person outside of Walde, such as by an email address. */
  readonly requester?: CloudCaseUser | { readonly external: string };
}

/** A file that cloud code holds. */
export interface CloudCaseFileParams extends CaseChangeOptions {
  readonly name: string;
  readonly contentType: string;
  readonly body: Uint8Array | Blob;
}

/** The cases of the site, `this.cloud().cases()`. */
export interface WaldeCloudCasesOperations {
  /**
   * The cases that match every filter given, the latest change first. Read on
   * until `nextCursor` is empty. Without `requester` these are the cases of
   * everybody. Needs `read`.
   */
  list(params?: CloudCaseListParams): WaldeCaseResolvable<WaldeCasePage<WaldeCloudCase>>;
  /** The paths of the categories that the project declares. Needs `read`. */
  categories(): WaldeCaseResolvable<readonly string[]>;
  /** Starts a run of a workflow and opens a case for it. Needs `runs`. */
  startExecution(params: CloudStartExecutionOnNewCaseParams): WaldeCaseResolvable<StartedTaskExecution>;
}

/**
 * One case, `this.cloud().case({ reference })` or `.case({ id })`. A change
 * answers only which case it changed. A refusal of the platform resolves to
 * a `WaldeCaseError`.
 */
export interface WaldeCloudCaseOperations {
  /** The case. Compare its `requester` with the signed-in user before you show it. Needs `read`. */
  get(): WaldeCaseResolvable<WaldeCloudCase>;
  /** The log of the case, comments of your team included. Needs `read`. */
  events(params?: CaseEventsParams): WaldeCaseResolvable<WaldeCaseEventPage>;
  /** The files of the case. Needs `read`. */
  files(): WaldeCaseResolvable<readonly WaldeCaseFile[]>;
  /** The file with an address that saves it. Whoever has the address can use it for a few minutes. Needs `read`. */
  openFile(file: { readonly id: string }): WaldeCaseResolvable<OpenedCaseFile>;
  /** Needs `write`, as the operations up to `attachFile` do. */
  comment(params: CaseCommentParams & CaseChangeOptions): WaldeCaseResolvable<PostedCaseComment>;
  setTitle(title: string, options?: CaseChangeOptions): WaldeCaseResolvable<CaseReference>;
  setCategory(category: string, options?: CaseChangeOptions): WaldeCaseResolvable<CaseReference>;
  /** Adds the tag, or replaces the value it has. */
  setTag(key: string, value: string, options?: CaseChangeOptions): WaldeCaseResolvable<CaseReference>;
  removeTag(key: string, options?: CaseChangeOptions): WaldeCaseResolvable<CaseReference>;
  /** Makes all the changes, or none when one of them is refused. */
  edit(changes: readonly CaseDetailChange[], options?: CaseChangeOptions): WaldeCaseResolvable<CaseReference>;
  attachFile(file: CloudCaseFileParams): WaldeCaseResolvable<AttachedCaseFile>;
  /** Needs `manage`, as the operations up to `reopen` do. */
  assign(params: { readonly user: CloudCaseUser } & CaseChangeOptions): WaldeCaseResolvable<CaseReference>;
  setStatus(params: CaseStatusParams & CaseChangeOptions): WaldeCaseResolvable<CaseReference>;
  /** Ends the case with an outcome, and its active run with it. It is not named `resolve`, which runs a chain. */
  resolveAs(params: CaseResolutionParams & CaseChangeOptions): WaldeCaseResolvable<CaseReference>;
  reopen(params: { readonly reason: string } & CaseChangeOptions): WaldeCaseResolvable<CaseReference>;
  /** Starts another run on this case, which must have none that is active. Needs `runs`, as the operations up to `cancelExecution` do. */
  startExecution(params: StartExecutionParams & CaseChangeOptions): WaldeCaseResolvable<StartedTaskExecution>;
  /**
   * Holds a run at its next step. What is in progress goes on, and its result
   * is kept. Without `executionId`, the latest run of the case is meant, here
   * and in the next two. A run whose state does not allow the change answers a
   * `WaldeWorkflowError`, such as `run-ended`.
   */
  pauseExecution(params: CasePauseParams & CaseChangeOptions): WaldeCaseResolvable<CaseReference>;
  /** Lets a paused run go on where it stood. */
  resumeExecution(params?: CaseRunParams & CaseChangeOptions): WaldeCaseResolvable<CaseReference>;
  /**
   * Ends a run at once. The case is resolved as cancelled. To give it another
   * outcome, end both with `resolveAs`.
   */
  cancelExecution(params?: CaseRunParams & CaseChangeOptions): WaldeCaseResolvable<CaseReference>;
  /**
   * Deletes the case for good, with its runs, comments and files. Only a
   * resolved case can be deleted, and nothing brings it back. Needs `delete`.
   */
  delete(options?: CaseChangeOptions): WaldeCaseResolvable<CaseReference>;
}
