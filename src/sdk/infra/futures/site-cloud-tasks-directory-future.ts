import { Future, Result, ok } from '@/std';

import type { CloudTaskSourceFile, TaskSourceKind } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { listTaskFiles } from '@/sdk/infra/adapters/cloud-source-files';
import type { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { debugLog } from '@/std';

import { SiteCloudTasksPushFuture, type SiteCloudTasksPushOptions } from './site-cloud-tasks-push-future';

/** One task directory of a push, with the kind its files are read as. */
export interface SiteCloudTasksDirectory {
  readonly path: string;
  readonly sourceKind: TaskSourceKind;
}

export interface SiteCloudTasksDirectoryFutureParams {
  parent: WaldeAdmin;
  siteId: string;
  /** The task directories of the push, in the order their files are pushed. */
  directories: readonly SiteCloudTasksDirectory[];
  storesDirectoryPath: string;
  userPoolsDirectoryPath: string;
}

/**
 * The future of a push over whole directories: every `.ts` file of each
 * directory is a task, `index.ts` excluded. A missing directory holds none,
 * which is what lets a project push its stores alone.
 */
export class SiteCloudTasksDirectoryFuture extends Future<SiteCloudTasksDirectoryFuture, WaldeAdmin> {
  private readonly siteId: string;
  private readonly directories: readonly SiteCloudTasksDirectory[];
  private readonly storesDirectoryPath: string;
  private readonly userPoolsDirectoryPath: string;

  constructor(params: SiteCloudTasksDirectoryFutureParams) {
    super({ parent: params.parent });
    this.siteId = params.siteId;
    this.directories = params.directories;
    this.storesDirectoryPath = params.storesDirectoryPath;
    this.userPoolsDirectoryPath = params.userPoolsDirectoryPath;
  }

  /**
   * `onNewRequiredEntries` hears, before the deploy is triggered, the
   * required entries the push declares that the site does not declare yet;
   * `onUndeclaredReads` the configuration a task reads and does not declare.
   */
  push(options: SiteCloudTasksPushOptions = {}): SiteCloudTasksPushFuture {
    return new SiteCloudTasksPushFuture({
      ...options,
      parent: this.parent,
      siteId: this.siteId,
      taskFiles: [],
      taskFilesProvider: async () => await this.resolveTaskFiles(),
      storesDirectoryPath: this.storesDirectoryPath,
      userPoolsDirectoryPath: this.userPoolsDirectoryPath,
    });
  }

  async resolve(): Promise<Result<SiteCloudTasksDirectoryFuture, never>> {
    return ok(this);
  }

  /**
   * The task files of every directory, each with the kind its directory
   * gives it. A missing directory holds none; a path that exists but is not
   * a directory is refused.
   */
  async resolveTaskFiles(): Promise<CloudTaskSourceFile[]> {
    const taskFiles: CloudTaskSourceFile[] = [];
    for (const directory of this.directories) {
      const files = await listTaskFiles(directory.path);
      debugLog('Task directory enumerated', {
        directoryPath: directory.path,
        sourceKind: directory.sourceKind,
        resolvedCount: files.length,
        resolvedNames: files.map((file) => file.filePath),
      });
      taskFiles.push(...files.map((file) => ({ ...file, sourceKind: directory.sourceKind })));
    }
    return taskFiles;
  }
}
