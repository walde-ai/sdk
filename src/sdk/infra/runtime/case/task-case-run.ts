import type { CollectedCasePosts } from '@/sdk/domain/entities/case/step-post';
import type { TaskCase } from '@/sdk/domain/entities/task-case';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import type { IStepCaseFilesFactory, StepCaseFilesAccess } from '@/sdk/domain/ports/out/step-case-files';

import { CasePostCollector } from './case-post-collector';
import { LogOnlyCase } from './log-only-case';
import { StepCase } from './step-case';

/** What the runtime knows of an invocation when it opens the case. */
export interface TaskCaseRequest {
  readonly logger: ITaskLogger;
  /** Ends the transfers of files when it fires. */
  readonly signal: AbortSignal;
  /** Null for a task that runs outside a workflow. */
  readonly step: {
    /** Null when the invocation names no route for files, as one from a platform older than this SDK. */
    readonly files: StepCaseFilesAccess | null;
  } | null;
}

/** The case of one invocation: what its handler calls, and what the runtime does when the handler has ended. */
export interface TaskCaseRun {
  readonly taskCase: TaskCase;
  /** Answers what was posted. Nothing that comes later counts. */
  close(): CollectedCasePosts;
}

/** Opens the case of one invocation. A process can run several at a time, so each gets its own. */
export type TaskCaseFactory = (request: TaskCaseRequest) => TaskCaseRun;

export function createTaskCaseFactory(files: IStepCaseFilesFactory): TaskCaseFactory {
  return ({ logger, signal, step }) => {
    const collector = new CasePostCollector(logger);
    const taskCase = step === null
      ? new LogOnlyCase({ collector, logger })
      : new StepCase({ collector, files: step.files === null ? null : files.create({ access: step.files, signal }) });
    return { taskCase, close: () => collector.close() };
  };
}
