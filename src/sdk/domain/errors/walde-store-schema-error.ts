import { WaldeUserError } from './walde-user-error';

/**
 * A document that does not fit the store's declared schema versions: a write
 * the current version refuses, a stored document of a version the code no
 * longer lists, a legacy document no version accepts, or an upgrade that
 * throws. The message names the store and the key.
 *
 * @example
 * ```typescript
 * throw new WaldeStoreSchemaError('Store "leads" rejected the document "ada@example.com": ...', { store: 'leads', key: 'ada@example.com' });
 * ```
 */
export class WaldeStoreSchemaError extends WaldeUserError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, details);
  }
}
