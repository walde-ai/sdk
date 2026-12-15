import { WaldeSystemError } from './walde-system-error';

/**
 * A store engine failed to carry an operation through: the table or the
 * local files could not be reached or written. An IAM refusal that reaches
 * the SDK — a role without access to the table — surfaces with the IAM error
 * name, as does every other engine failure with the engine's error name and
 * message.
 *
 * @example
 * ```typescript
 * throw new WaldeStoreEngineError('Store "leads": AccessDeniedException — ...', cause, { store: 'leads', operation: 'put', errorName: 'AccessDeniedException' });
 * ```
 */
export class WaldeStoreEngineError extends WaldeSystemError {
  constructor(message: string, cause: Error | undefined, details?: Record<string, unknown>) {
    super(message, cause, details);
  }
}
