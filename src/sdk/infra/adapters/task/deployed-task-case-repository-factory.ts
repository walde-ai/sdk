import { casesNotAvailable } from '@/sdk/domain/entities/case/cases-not-available';
import type { ITaskCaseRepository, ITaskCaseRepositoryFactory, TaskCaseInvocation } from '@/sdk/domain/ports/out/task-case-repository';

import type { DeployedTaskAccess } from './deployed-task-access';
import { HttpTaskCaseRepository } from './http-task-case-repository';

/** The cases of the site for a deployed task. */
export class DeployedTaskCaseRepositoryFactory implements ITaskCaseRepositoryFactory {
  constructor(private readonly access: Pick<DeployedTaskAccess, 'forCalls'>) {}

  create(invocation: TaskCaseInvocation): ITaskCaseRepository {
    return new HttpTaskCaseRepository(this.access.forCalls({ what: 'the cases', notHere: casesNotAvailable }), invocation);
  }
}
