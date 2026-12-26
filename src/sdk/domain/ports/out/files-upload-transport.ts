import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { WaldeUploadTarget } from '@/sdk/domain/entities/file';

/**
 * Posts one file with an upload target a handler minted, straight to the
 * storage the target names. The browser adapter posts a multipart form
 * with `fetch` and maps the storage's refusals to `WaldeFilesError`
 * (`target-expired`, `upload-refused`); a failure of the network resolves
 * to `WaldeNetworkError`, and so does an aborted `signal`.
 */
export interface IFilesUploadTransport {
  upload(target: WaldeUploadTarget, file: Blob, signal?: AbortSignal): Promise<Result<void, WaldeError>>;
}
