import { Result, ok, err } from '@/std';

import { File } from '@/sdk/domain/entities';
import { AssetUploadCredentialsRepo } from '@/sdk/domain/ports/out/asset-upload-credentials-repo';
import { RemoteFilesRepo } from '@/sdk/domain/ports/out/remote-files-repo';
import { WaldeUnexpectedError, WaldeUploadError } from '@/sdk/domain/errors';
import { FolderUpload } from '@/sdk/domain/interactors/folder-upload';
import type { UploadProgress } from '@/sdk/domain/interactors/folder-upload';

export interface AssetS3FilesRepoFactory {
  create(siteId: string): RemoteFilesRepo;
}

export class UploadAssetFromFolder {
  constructor(
    private readonly assetUploadCredentialsRepo: AssetUploadCredentialsRepo,
    private readonly s3AssetFilesRepoFactory: AssetS3FilesRepoFactory
  ) {}

  /**
   * Uploads every file that the storage takes.
   * @returns A `WaldeUploadError` that names the files when any did not arrive
   */
  async execute(
    files: File[],
    siteId: string,
    onProgress?: UploadProgress
  ): Promise<Result<void, Error>> {
    try {
      if (files.length === 0) { return ok(undefined); }
      const credentials = await this.assetUploadCredentialsRepo.requestCredentials(siteId);
      if (!credentials.isValid()) {
        return err(new WaldeUnexpectedError('Invalid upload credentials received', new Error('Credentials validation failed')));
      }
      const upload = new FolderUpload({
        total: files.length,
        remoteFilesRepo: this.s3AssetFilesRepoFactory.create(siteId),
        credentials,
        renewCredentials: () => this.assetUploadCredentialsRepo.requestCredentials(siteId),
        ...(onProgress !== undefined ? { onProgress } : {}),
      });
      await upload.send(files);
      const [first, ...others] = upload.failures;
      if (first === undefined) {
        return ok(undefined);
      }
      return err(new WaldeUploadError({
        noun: 'assets',
        total: files.length,
        failures: [first, ...others],
        heldBack: [],
        siteState: `${upload.arrived.length} of them ${upload.arrived.length === 1 ? 'is' : 'are'} new on the site. Push again to upload the others.`,
      }));
    } catch (error) {
      return err(error instanceof Error ? error : new WaldeUnexpectedError('Unknown error occurred', error as Error));
    }
  }
}
