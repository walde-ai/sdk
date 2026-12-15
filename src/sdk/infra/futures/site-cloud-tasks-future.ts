import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { taskSourceKindOfDirectory } from '@/sdk/infra/adapters/cloud-source-files';
import type { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { Future, Result, ok } from '@/std';

import { SiteCloudTaskFileFuture } from './site-cloud-task-file-future';
import { SiteCloudTasksDirectoryFuture } from './site-cloud-tasks-directory-future';

export interface SiteCloudTasksFutureParams {
  parent: WaldeAdmin;
  siteId: string;
}

/**
 * The parameters the push chain takes: the task directories, the stores
 * directory and the user pools directory. Each entry of `tasks` is a directory of task files — the
 * canonical `tasks` one, the legacy `apis` one, or both — and `stores` is
 * the stores directory beside them, existing or not; a missing directory
 * means no stores. `userPools` is the user pools directory, read the same way.
 */
export interface SiteCloudTasksDirectoriesParams {
  tasks: readonly string[];
  stores: string;
  userPools: string;
}

export interface SiteCloudTasksFileParams {
  path: string;
  stores: string;
  userPools: string;
}

/**
 * The chain that pushes a site's tasks: `admin.site({ id }).tasks()`. The
 * future is navigation only — resolving it directly is a usage error.
 */
export class SiteCloudTasksFuture extends Future<SiteCloudTasksFuture, WaldeAdmin> {
  private readonly siteId: string;

  constructor(params: SiteCloudTasksFutureParams) {
    super({ parent: params.parent });
    this.siteId = params.siteId;
  }

  /** Push one task file. */
  file(params: SiteCloudTasksFileParams): SiteCloudTaskFileFuture {
    if (!params.path) {
      throw new WaldeConfigurationError('A file path is required for a task file push');
    }
    if (!params.stores) {
      throw new WaldeConfigurationError('The stores directory is required for a task file push, existing or not; a missing directory means no stores');
    }
    if (!params.userPools) {
      throw new WaldeConfigurationError('The user pools directory is required for a task file push, existing or not; a missing directory means no user pools');
    }
    return new SiteCloudTaskFileFuture({
      parent: this.parent,
      siteId: this.siteId,
      filePath: params.path,
      storesDirectoryPath: params.stores,
      userPoolsDirectoryPath: params.userPools,
    });
  }

  /**
   * Push every task file of each directory. A directory named `apis` is read
   * as the legacy directory of Cloud APIs; every other as the canonical
   * tasks directory.
   */
  directories(params: SiteCloudTasksDirectoriesParams): SiteCloudTasksDirectoryFuture {
    if (params.tasks.length === 0) {
      throw new WaldeConfigurationError('At least one task directory is required for a task directories push');
    }
    for (const directory of params.tasks) {
      if (!directory) {
        throw new WaldeConfigurationError('Every task directory of a task directories push is required');
      }
    }
    if (!params.stores) {
      throw new WaldeConfigurationError('The stores directory is required for a task directories push, existing or not; a missing directory means no stores');
    }
    if (!params.userPools) {
      throw new WaldeConfigurationError('The user pools directory is required for a task directories push, existing or not; a missing directory means no user pools');
    }
    return new SiteCloudTasksDirectoryFuture({
      parent: this.parent,
      siteId: this.siteId,
      directories: params.tasks.map((directory) => ({ path: directory, sourceKind: taskSourceKindOfDirectory(directory) })),
      storesDirectoryPath: params.stores,
      userPoolsDirectoryPath: params.userPools,
    });
  }

  /** The same push, named for the directories it reads; the chain takes a list because a workspace may hold both the canonical and the legacy one. */
  directory(params: SiteCloudTasksDirectoriesParams): SiteCloudTasksDirectoryFuture {
    return this.directories(params);
  }

  async resolve(): Promise<Result<SiteCloudTasksFuture, never>> {
    return ok(this);
  }
}
