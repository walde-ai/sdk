import type { WaldeUploadTarget } from '@/sdk/domain/entities/file';

/**
 * Moves a file's bytes between the disk and the storage with a target the
 * admin API minted: the node admin client's adapter streams the file into
 * a multipart POST of known length, and a download's answer to a path.
 * The browser client has none. A failure throws an `Error` whose message
 * is the sentence the caller shows.
 */
export interface ISiteFileTransfer {
  /** The size of the file at `filePath` in bytes; throws when it is not a readable file. */
  sizeOf(filePath: string): Promise<number>;
  upload(target: WaldeUploadTarget, filePath: string, contentType: string): Promise<void>;
  download(url: string, destPath: string): Promise<void>;
}
