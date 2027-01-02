import { WaldeUserError } from './walde-user-error';

/** Every code, in the order of docs/api/endpoints.md. */
export const WALDE_ME_ERROR_CODES = Object.freeze(['me/invalid-name', 'me/not-a-user', 'me/not-registered'] as const);

/** Why a request on a person's own record was refused. */
export type WaldeMeErrorCode = (typeof WALDE_ME_ERROR_CODES)[number];

/** Whether a string is one of {@link WALDE_ME_ERROR_CODES}. */
export function isWaldeMeErrorCode(value: string): value is WaldeMeErrorCode {
  return (WALDE_ME_ERROR_CODES as readonly string[]).includes(value);
}

/**
 * A request on a person's own record that the platform refused. `code` names
 * the rule; the message is the sentence the platform wrote after it.
 *
 * @example
 * ```typescript
 * const saved = await admin.me().setName({ firstName: '', lastName: '' }).resolve();
 * if (saved.isErr() && saved.unwrapErr() instanceof WaldeMeError) {
 *   console.log(saved.unwrapErr().code); // 'me/invalid-name'
 * }
 * ```
 */
export class WaldeMeError extends WaldeUserError {
  constructor(public readonly code: WaldeMeErrorCode, message: string, details?: Record<string, unknown>) {
    super(message, { ...(details ?? {}), code });
    this.name = 'WaldeMeError';
  }
}
