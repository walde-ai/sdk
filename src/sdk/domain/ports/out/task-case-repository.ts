import type { TaskOneCaseOperations, TaskSiteCaseOperations } from '@/sdk/domain/entities/case/task-case-operations';
import type { WaldeCaseCapability } from '@/sdk/domain/entities/grant/case-grant';
import type { StartedCaseUpload } from '@/sdk/domain/entities/case/walde-case-file';

/** Where the bytes of a file go, as `start-upload` answers it. */
export type CaseUploadTarget = Extract<StartedCaseUpload, { readonly kind: 'upload' }>['target'];

/** The invocation that works on cases, as the platform is told. */
export interface TaskCaseInvocation {
  /** The name of the task whose code runs. */
  readonly task: string;
  /** The id of the case that the code runs for as a step, or null. A step cannot end its own case. */
  readonly ownCase: string | null;
  /** Ends the transfer of a file when the time of the invocation is over. */
  readonly signal: AbortSignal;
}

/** The invocation, with what its handler grants. The platform does not trust the grants it is told: it reads those of the push. */
export interface TaskCaseCaller extends TaskCaseInvocation {
  readonly capabilities: readonly WaldeCaseCapability[];
}

/**
 * The cases of the site, for one operation of a handler. It rejects with a
 * `WaldeCaseError` or a `WaldeWorkflowError` for a refusal of the platform,
 * and with a `WaldeSystemError` when the platform cannot be reached.
 */
export interface ITaskCaseRepository {
  onSite<Op extends keyof TaskSiteCaseOperations>(
    op: Op,
    members: TaskSiteCaseOperations[Op]['members'],
  ): Promise<TaskSiteCaseOperations[Op]['answer']>;

  /** `address` is the id of the case, or its number in digits. */
  onCase<Op extends keyof TaskOneCaseOperations>(
    address: string,
    op: Op,
    members: TaskOneCaseOperations[Op]['members'],
  ): Promise<TaskOneCaseOperations[Op]['answer']>;

  /** Answers `ended` when the storage no longer takes the target, so that the caller asks for another. */
  upload(target: CaseUploadTarget, file: Blob): Promise<'uploaded' | 'ended'>;
}

export interface ITaskCaseRepositoryFactory {
  /**
   * For one operation: its calls share one limit of time.
   *
   * @throws WaldeUsageError where there are no cases, such as outside a deployed task
   */
  create(caller: TaskCaseCaller): ITaskCaseRepository;
}
