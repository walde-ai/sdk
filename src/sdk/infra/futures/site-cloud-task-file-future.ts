import { Future, Result, ok } from '@/std';

import { taskSourceKindOfFile } from '@/sdk/infra/adapters/cloud-source-files';
import type { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';

import { SiteCloudTasksPushFuture } from './site-cloud-tasks-push-future';

export interface SiteCloudTaskFileFutureParams {
  parent: WaldeAdmin;
  siteId: string;
  filePath: string;
  storesDirectoryPath: string;
  userPoolsDirectoryPath: string;
}

/**
 * The future of a push of one task file. The file is read as a task of the
 * kind its directory gives it: a file of a directory named `apis` is a
 * legacy Cloud API, any other is a canonical task.
 */
export class SiteCloudTaskFileFuture extends Future<SiteCloudTaskFileFuture, WaldeAdmin> {
  private readonly siteId: string;
  private readonly filePath: string;
  private readonly storesDirectoryPath: string;
  private readonly userPoolsDirectoryPath: string;

  constructor(params: SiteCloudTaskFileFutureParams) {
    super({ parent: params.parent });
    this.siteId = params.siteId;
    this.filePath = params.filePath;
    this.storesDirectoryPath = params.storesDirectoryPath;
    this.userPoolsDirectoryPath = params.userPoolsDirectoryPath;
  }

  push(): SiteCloudTasksPushFuture {
    return new SiteCloudTasksPushFuture({
      parent: this.parent,
      siteId: this.siteId,
      taskFiles: [{ filePath: this.filePath, sourceKind: taskSourceKindOfFile(this.filePath) }],
      storesDirectoryPath: this.storesDirectoryPath,
      userPoolsDirectoryPath: this.userPoolsDirectoryPath,
    });
  }

  async resolve(): Promise<Result<SiteCloudTaskFileFuture, never>> {
    return ok(this);
  }
}
