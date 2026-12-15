import { WaldeError } from './walde-error';
import { WaldeUnexpectedError } from './walde-unexpected-error';

/**
 * The `WaldeError` a caught value already is, or the `WaldeUnexpectedError`
 * wrapping it, so that a boundary answering a `Result<_, WaldeError>` never
 * leaks a bare rejection.
 */
export function toWaldeError(error: unknown): WaldeError {
  if (error instanceof WaldeError) {
    return error;
  }
  if (error instanceof Error) {
    return new WaldeUnexpectedError(error.message, error);
  }
  return new WaldeUnexpectedError(String(error), new Error(String(error)));
}
