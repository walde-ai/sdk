import { WaldeUserError } from './walde-user-error';

/**
 * Thrown by the handler of a tool to tell the model what went wrong, in the
 * developer's own words. It is the only error whose message reaches the
 * model: any other one is answered as `<tool> failed.` and goes to the log.
 *
 * @example
 * ```typescript
 * throw new WaldeToolError(`There is no order ${input.orderId}.`);
 * ```
 */
export class WaldeToolError extends WaldeUserError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, details);
    this.name = 'WaldeToolError';
  }
}

/** Recognizes a `WaldeToolError` by name too, as a bundle may carry its own copy of the class. */
export function isWaldeToolError(error: unknown): error is WaldeToolError {
  return error instanceof WaldeToolError || (error instanceof Error && error.name === 'WaldeToolError');
}
