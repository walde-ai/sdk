import { WaldeSystemError } from './walde-system-error';

/**
 * A file store engine failed to carry an operation through: the storage,
 * a permission, or the signing session of a download target failed. The
 * details name the store, the operation and the engine's error name.
 *
 * @example
 * ```typescript
 * throw new WaldeFilesEngineError('File store "contracts": AccessDenied — ...', cause, { fileStore: 'contracts', operation: 'put', errorName: 'AccessDenied' });
 * ```
 */
export class WaldeFilesEngineError extends WaldeSystemError {
  constructor(message: string, cause: Error | undefined, details?: Record<string, unknown>) {
    super(message, cause, details);
  }
}
