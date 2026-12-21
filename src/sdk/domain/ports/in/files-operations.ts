import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type {
  WaldeDownloadTarget,
  WaldeFile,
  WaldeFileBody,
  WaldeFilesPage,
  WaldeUploadTarget,
} from '@/sdk/domain/entities/file';

/** A terminal file store operation: resolve it to run it. */
export interface WaldeFilesResolvable<T> {
  resolve(): Promise<Result<T, WaldeError>>;
}

/** What `put` writes: the bytes (a string is written as UTF-8) and the content type, kept verbatim. */
export interface WaldeFilePutInput {
  readonly body: Uint8Array | string;
  readonly contentType: string;
}

/** What `uploadTarget` signs for: the content type the page will upload, required and kept verbatim. */
export interface WaldeUploadTargetOptions {
  readonly contentType: string;
}

/** How `read` loads: at most `maxBytes`, refusing a larger file with `too-large` before loading it. */
export interface WaldeFileReadOptions {
  readonly maxBytes: number;
}

/**
 * `list(prefix)`: one page of the store's files under `prefix`, in the
 * order the storage lists keys. `limit` takes 1 to 1,000 (1,000 by
 * default) and `cursor` resumes after a previous page.
 */
export interface WaldeFilesListOperation extends WaldeFilesResolvable<WaldeFilesPage> {
  limit(limit: number): WaldeFilesListOperation;
  cursor(cursor: string): WaldeFilesListOperation;
}

/**
 * The operations of one file store, `this.cloud().files(Store)`. A path
 * that breaks the path rule throws `WaldeValidationError` when the future
 * is created; every other refusal resolves.
 */
export interface WaldeFilesOperations {
  /** Store a file, replacing the file at the same path. Needs `write`. */
  put(path: string, input: WaldeFilePutInput): WaldeFilesResolvable<WaldeFile>;
  /** The file's metadata, or `none` when no file is at the path. Needs `read`. */
  get(path: string): WaldeFilesResolvable<Option<WaldeFile>>;
  /** The file's bytes, or `none` when no file is at the path. Needs `read`. */
  read(path: string, options: WaldeFileReadOptions): WaldeFilesResolvable<Option<WaldeFileBody>>;
  /** Delete the file; succeeds when it is already gone. Needs `write`. */
  delete(path: string): WaldeFilesResolvable<void>;
  /** One page of the files under `prefix` (`''` for the whole store). Needs `read`. */
  list(prefix: string): WaldeFilesListOperation;
  /** A five-minute address that hands the file to a visitor. Needs `read`. */
  downloadTarget(path: string): WaldeFilesResolvable<WaldeDownloadTarget>;
  /**
   * A ten-minute form a page uploads the file at `path` with, straight to
   * the storage, through `walde.files().upload(target, file)`. The storage
   * accepts that exact content type and sizes up to the store's
   * `maxSizeBytes` alone. Needs `write`.
   */
  uploadTarget(path: string, options: WaldeUploadTargetOptions): WaldeFilesResolvable<WaldeUploadTarget>;
}
