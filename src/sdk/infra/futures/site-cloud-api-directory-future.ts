import type { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { Future, Result, ok } from '@/std';

import { SiteCloudTasksDirectoryFuture } from './site-cloud-tasks-directory-future';
import type { SiteCloudTasksPushFuture, SiteCloudTasksPushOptions } from './site-cloud-tasks-push-future';

export interface SiteCloudApiDirectoryFutureParams {
  parent: WaldeAdmin;
  siteId: string;
  directoryPath: string;
  storesDirectoryPath: string;
  userPoolsDirectoryPath: string;
}

/**
 * The legacy push over the APIs directory: every handler file of the
 * directory, each read as a Cloud API. It delegates to the task directory
 * future with the legacy kind.
 */
export class SiteCloudApiDirectoryFuture extends Future<SiteCloudApiDirectoryFuture, WaldeAdmin> {
  private readonly siteId: string;
  private readonly directoryPath: string;
  private readonly storesDirectoryPath: string;
  private readonly userPoolsDirectoryPath: string;

  constructor(params: SiteCloudApiDirectoryFutureParams) {
    super({ parent: params.parent });
    this.siteId = params.siteId;
    this.directoryPath = params.directoryPath;
    this.storesDirectoryPath = params.storesDirectoryPath;
    this.userPoolsDirectoryPath = params.userPoolsDirectoryPath;
  }

  push(options: SiteCloudTasksPushOptions = {}): SiteCloudTasksPushFuture {
    return this.tasksDirectory().push(options);
  }

  async resolve(): Promise<Result<SiteCloudApiDirectoryFuture, never>> {
    return ok(this);
  }

  /**
   * The handlers of the APIs directory. A missing directory holds none — a
   * project of stores or user pools alone still pushes — and a path that
   * exists but is not a directory is refused.
   */
  async resolveFilePaths(): Promise<string[]> {
    const files = await this.tasksDirectory().resolveTaskFiles();
    return files.map((file) => file.filePath);
  }

  private tasksDirectory(): SiteCloudTasksDirectoryFuture {
    return new SiteCloudTasksDirectoryFuture({
      parent: this.parent,
      siteId: this.siteId,
      directories: [{ path: this.directoryPath, sourceKind: 'apis' }],
      storesDirectoryPath: this.storesDirectoryPath,
      userPoolsDirectoryPath: this.userPoolsDirectoryPath,
    });
  }
}
