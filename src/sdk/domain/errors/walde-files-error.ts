import { WaldeUserError } from './walde-user-error';

/**
 * Why a file store operation was refused: a content type that matches no
 * entry of the store's `accept` (`content-type-refused`), a file over the
 * store's `maxSizeBytes` or the call's `maxBytes` (`too-large`), a
 * download target of a path that holds no file (`file-not-found`), an
 * upload whose target expired or was not signed for it (`target-expired`),
 * or an upload the storage refused because its size or content type
 * differs from the one the target was minted for (`upload-refused`).
 */
export type WaldeFilesErrorReason = 'content-type-refused' | 'too-large' | 'file-not-found' | 'target-expired' | 'upload-refused';

/** Every reason, in the order the docs list them. */
export const WALDE_FILES_ERROR_REASONS: readonly WaldeFilesErrorReason[] = Object.freeze([
  'content-type-refused',
  'too-large',
  'file-not-found',
  'target-expired',
  'upload-refused',
]);

/**
 * A file store operation refused for a reason of the store's own rules.
 * `reason` names it; the details carry the store and the path.
 *
 * @example
 * ```typescript
 * throw new WaldeFilesError('file-not-found', 'No file at "acme/42.pdf" in the file store "contracts".', { fileStore: 'contracts', path: 'acme/42.pdf' });
 * ```
 */
export class WaldeFilesError extends WaldeUserError {
  public readonly reason: WaldeFilesErrorReason;

  constructor(reason: WaldeFilesErrorReason, message: string, details?: Record<string, unknown>) {
    super(message, { ...(details ?? {}), reason });
    this.reason = reason;
  }
}
