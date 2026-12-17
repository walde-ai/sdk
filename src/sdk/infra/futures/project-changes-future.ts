import { Future, Result, err, ok } from '@/std';

import type { ProjectChangesPage } from '@/sdk/domain/entities/project-change';
import { WaldeError, WaldeUsageError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { ProjectDeploymentsRepository } from '@/sdk/domain/ports/out/project-deployments-repository';

import { validateChangeId, validateListLimit } from './deploy-history-params';

export interface ProjectChangesFutureParams {
  readonly deploymentsRepo: ProjectDeploymentsRepository;
  readonly projectId: string;
}

/** `project({ id }).changes()`: navigation to a project's recorded changes. */
export class ProjectChangesFuture extends Future<never, never> {
  constructor(private readonly params: ProjectChangesFutureParams) {
    super({ parent: undefined as never });
  }

  /**
   * The changes newest first. `limit` is an integer from 1 to 50 and
   * `before` a change id of 4 to 40 hexadecimal characters; anything else
   * throws `WaldeValidationError` here.
   */
  list(params: { limit: number; before?: string }): ProjectChangesListFuture {
    const limit = validateListLimit(params?.limit);
    const before = params?.before === undefined ? undefined : validateChangeId(params.before, 'before');
    return new ProjectChangesListFuture({ ...this.params, limit, before });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('ProjectChangesFuture is a navigation future and cannot be resolved directly. Call .list({ limit }).');
  }
}

/** `project({ id }).changes().list({ limit, before })`. */
export class ProjectChangesListFuture extends Future<ProjectChangesPage, never> {
  constructor(private readonly params: ProjectChangesFutureParams & { limit: number; before?: string }) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<ProjectChangesPage, WaldeError>> {
    try {
      return ok(await this.params.deploymentsRepo.listChanges({
        projectId: this.params.projectId,
        limit: this.params.limit,
        ...(this.params.before !== undefined ? { before: this.params.before } : {}),
      }));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
