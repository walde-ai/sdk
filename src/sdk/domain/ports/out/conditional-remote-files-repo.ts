import type { File, UiUploadCredentials } from '@/sdk/domain/entities';
import type { RemoteFilesRepo } from '@/sdk/domain/ports/out/remote-files-repo';

/** What the storage must hold under a file's path for the file to be written. */
export type RemoteFileCondition =
  | { readonly kind: 'absent' }
  | { readonly kind: 'etag'; readonly etag: string };

export interface ConditionalUpload {
  readonly file: File;
  readonly credentials: UiUploadCredentials;
  readonly condition: RemoteFileCondition;
}

export type ConditionalUploadAnswer = 'written' | 'refused' | 'unchecked';

/** A remote storage that can check and write a file in one atomic operation. */
export interface ConditionalRemoteFilesRepo extends RemoteFilesRepo {
  /**
   * Writes the file only when the storage meets the condition at that moment.
   * @returns `refused` when it does not, and `unchecked` when the credentials
   * may not read the file and so nothing tells; nothing was written then
   */
  uploadFileIf(upload: ConditionalUpload): Promise<ConditionalUploadAnswer>;
}
