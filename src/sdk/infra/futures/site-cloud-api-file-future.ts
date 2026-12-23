import type { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { Future, Result, ok } from '@/std';

import type { SiteCloudTasksPushFuture, SiteCloudTasksPushOptions } from './site-cloud-tasks-push-future';
import { SiteCloudTaskFileFuture } from './site-cloud-task-file-future';

export interface SiteCloudApiFileFutureParams {
  parent: WaldeAdmin;
  siteId: string;
  filePath: string;
  storesDirectoryPath: string;
  userPoolsDirectoryPath: string;
}

/**
 * The legacy push of one handler file. It delegates to the task file future,
 * which reads a file by the directory that holds it.
 */
export class SiteCloudApiFileFuture extends Future<SiteCloudApiFileFuture, WaldeAdmin> {
  private readonly siteId: string;
  private readonly filePath: string;
  private readonly storesDirectoryPath: string;
  private readonly userPoolsDirectoryPath: string;

  constructor(params: SiteCloudApiFileFutureParams) {
    super({ parent: params.parent });
    this.siteId = params.siteId;
    this.filePath = params.filePath;
    this.storesDirectoryPath = params.storesDirectoryPath;
    this.userPoolsDirectoryPath = params.userPoolsDirectoryPath;
  }

  push(options: SiteCloudTasksPushOptions = {}): SiteCloudTasksPushFuture {
    return new SiteCloudTaskFileFuture({
      parent: this.parent,
      siteId: this.siteId,
      filePath: this.filePath,
      storesDirectoryPath: this.storesDirectoryPath,
      userPoolsDirectoryPath: this.userPoolsDirectoryPath,
    }).push(options);
  }

  async resolve(): Promise<Result<SiteCloudApiFileFuture, never>> {
    return ok(this);
  }
}
