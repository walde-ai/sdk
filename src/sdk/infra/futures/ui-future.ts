import { Future } from '@/std';
import type { Result } from '@/std';
import { ok, err } from '@/std';
import { File } from '@/sdk/domain/entities';
import { FirstDeployUi, UploadUiFromFolder, S3FilesRepoFactory } from '@/sdk/domain/interactors/ui/upload-ui-from-folder';
import { UiUploadCredentialsRepo } from '@/sdk/domain/ports/out/ui-upload-credentials-repo';
import { WaldeUnexpectedError } from '@/sdk/domain/errors';

export interface UiFutureParams {
  parent: any;
  siteId: string;
  uiUploadCredentialsRepo: UiUploadCredentialsRepo;
  s3FilesRepoFactory: S3FilesRepoFactory;
  uploadPath: string;
  /** The folder in which a link of the built folder may lead anywhere but to a private name; without it, the built folder. */
  workspaceRoot?: string;
  onProgress: (current: number, total: number, filePath: string, success: boolean, error?: Error) => void;
  /** Hears of the entries of the folder that are never published, before anything is uploaded. */
  onLeftOut?: (paths: readonly string[]) => void;
  /** Set for a project's first deploy, which publishes only over the platform's placeholder page. */
  firstDeploy?: FirstDeployUi;
}

/**
 * Future for UI operations with method chaining
 */
export class UiFuture extends Future<void, UiFutureParams> {
  constructor(private params: UiFutureParams) {
    super({ parent: params.parent });
  }

  /**
   * Resolve the UI operation
   * @returns Result of the UI upload operation
   */
  async resolve(): Promise<Result<void, Error>> {
    try {
      const params = this.params;
      const { FileSystemLocalFilesReader } = await import('@/sdk/infra/adapters/filesystem/file-system-local-files-reader');
      const fileSystemReader = new FileSystemLocalFilesReader(params.workspaceRoot);
      const folder = await fileSystemReader.readFolder(params.uploadPath);
      if (folder.leftOut.length > 0) {
        params.onLeftOut?.(folder.leftOut);
      }
      const uploadInteractor = new UploadUiFromFolder(
        params.uiUploadCredentialsRepo,
        params.s3FilesRepoFactory
      );
      if (params.firstDeploy !== undefined) {
        return await uploadInteractor.executeFirstDeploy(folder, params.siteId, params.firstDeploy);
      }
      return await uploadInteractor.execute(folder, params.siteId, params.onProgress);
    } catch (error) {
      return err(error instanceof Error ? error : new WaldeUnexpectedError('Unknown error occurred', error as Error));
    }
  }
}
