import type { TaskOneCaseOperations, TaskSiteCaseOperations } from '@/sdk/domain/entities/case/task-case-operations';
import { WaldeSystemError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { ILocalEngine, LocalAnswer } from '@/sdk/domain/ports/out/local-engine';
import type { CaseUploadTarget, ITaskCaseRepository, ITaskCaseRepositoryFactory, TaskCaseCaller } from '@/sdk/domain/ports/out/task-case-repository';
import { caseApiErrorIn, unknownRefusalIn } from '@/sdk/infra/adapters/cases/case-refusal';
import type { TaskCallDependencies } from '@/sdk/infra/adapters/task/post-to-walde';
import { uploadCaseFile } from '@/sdk/infra/adapters/task/upload-case-file';

export interface LocalTaskCaseRepositoryFactoryDependencies extends Pick<TaskCallDependencies, 'fetchImpl' | 'pause'> {
  /** The engine of the dev server. It throws a `WaldeUsageError` when there are no cases. */
  readonly engine: () => ILocalEngine;
}

/**
 * The cases of `walde dev` for the code of the project. It asks the engine of
 * the same process, so nothing here signs, waits for another machine, or has
 * to run again. The engine checks the grants as the platform does.
 */
export class LocalTaskCaseRepositoryFactory implements ITaskCaseRepositoryFactory {
  constructor(private readonly dependencies: LocalTaskCaseRepositoryFactoryDependencies) {}

  create(caller: TaskCaseCaller): ITaskCaseRepository {
    const { engine, ...storage } = this.dependencies;
    return new LocalTaskCaseRepository({ ...storage, engine: engine() }, caller);
  }
}

interface LocalTaskCaseRepositoryDependencies extends Pick<TaskCallDependencies, 'fetchImpl' | 'pause'> {
  readonly engine: Pick<ILocalEngine, 'operateForTask'>;
}

class LocalTaskCaseRepository implements ITaskCaseRepository {
  constructor(
    private readonly dependencies: LocalTaskCaseRepositoryDependencies,
    private readonly caller: TaskCaseCaller,
  ) {}

  async onSite<Op extends keyof TaskSiteCaseOperations>(op: Op, members: TaskSiteCaseOperations[Op]['members']): Promise<TaskSiteCaseOperations[Op]['answer']> {
    return (await this.call(null, { ...members, op })) as TaskSiteCaseOperations[Op]['answer'];
  }

  async onCase<Op extends keyof TaskOneCaseOperations>(
    address: string,
    op: Op,
    members: TaskOneCaseOperations[Op]['members'],
  ): Promise<TaskOneCaseOperations[Op]['answer']> {
    return (await this.call(address, { ...members, op })) as TaskOneCaseOperations[Op]['answer'];
  }

  async upload(target: CaseUploadTarget, file: Blob): Promise<'uploaded' | 'ended'> {
    const { fetchImpl, pause } = this.dependencies;
    return await uploadCaseFile({ fetchImpl, pause, signal: this.caller.signal }, { target, file });
  }

  private async call(caseAddress: string | null, operation: { readonly op: string }): Promise<unknown> {
    const { task, capabilities, ownCase } = this.caller;
    const answer = await this.answerTo(operation.op, async () => await this.dependencies.engine.operateForTask({
      caller: { task, capabilities, ownCase },
      caseAddress,
      body: asSent(operation),
    }));
    if (answer.kind === 'refused') {
      throw failureOf(operation.op, answer);
    }
    return asSent(answer.payload);
  }

  private async answerTo(op: string, ask: () => Promise<LocalAnswer>): Promise<LocalAnswer> {
    try {
      return await ask();
    } catch (error) {
      const cause = error instanceof Error ? error : new Error(String(error));
      throw new WaldeSystemError(`walde dev could not run the operation "${op}" on cases: ${cause.message}`, cause, { operation: op });
    }
  }
}

/** What arrives of a value that is sent as JSON: a deployed task gets nothing else, and shares no object with the platform. */
function asSent(value: object): object {
  return JSON.parse(JSON.stringify(value)) as object;
}

function failureOf(op: string, { status, message, issues }: Extract<LocalAnswer, { readonly kind: 'refused' }>): WaldeError {
  const details = { operation: op, status };
  return caseApiErrorIn({ message, issues, details })
    ?? unknownRefusalIn(message, details)
    ?? new WaldeSystemError(`walde dev refused the operation "${op}" on cases: ${message}`, undefined, details);
}
