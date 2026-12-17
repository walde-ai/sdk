import { Future, Result, err, ok } from '@/std';

import type { ProjectChange } from '@/sdk/domain/entities/project-change';
import { WaldeError, WaldeUsageError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { ProjectDeploymentsRepository } from '@/sdk/domain/ports/out/project-deployments-repository';

export interface ProjectChangeFutureParams {
  readonly deploymentsRepo: ProjectDeploymentsRepository;
  readonly projectId: string;
  readonly changeId: string;
}

/** `project({ id }).change({ changeId })`: navigation to one recorded change. */
export class ProjectChangeFuture extends Future<never, never> {
  constructor(private readonly params: ProjectChangeFutureParams) {
    super({ parent: undefined as never });
  }

  /** The change its id or a 4-character-or-longer prefix of it names. */
  get(): ProjectChangeGetFuture {
    return new ProjectChangeGetFuture(this.params);
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('ProjectChangeFuture is a navigation future and cannot be resolved directly. Call .get().');
  }
}

/** `project({ id }).change({ changeId }).get()`. */
export class ProjectChangeGetFuture extends Future<ProjectChange, never> {
  constructor(private readonly params: ProjectChangeFutureParams) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<ProjectChange, WaldeError>> {
    try {
      return ok(await this.params.deploymentsRepo.getChange({ projectId: this.params.projectId, changeId: this.params.changeId }));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
