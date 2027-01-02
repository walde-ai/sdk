import { WaldeUserError } from './walde-user-error';

/** Every reason, in the order of docs/api/managing-members.md. */
export const WALDE_MEMBER_ERROR_REASONS = Object.freeze([
  'invalid-email',
  'invalid-access',
  'email-taken',
  'already-active',
  'too-many-projects',
  'exceeds-own-access',
  'own-access',
  'owner',
  'not-found',
  'changed',
  'invite-not-sent',
] as const);

/** Why a request on the members of an account was refused: the `member/<reason>` codes of the routes without their prefix. */
export type WaldeMemberErrorReason = (typeof WALDE_MEMBER_ERROR_REASONS)[number];

/** Whether a string is one of {@link WALDE_MEMBER_ERROR_REASONS}. */
export function isWaldeMemberErrorReason(value: string): value is WaldeMemberErrorReason {
  return (WALDE_MEMBER_ERROR_REASONS as readonly string[]).includes(value);
}

/**
 * A request on the members of an account that the platform refused. `reason`
 * names the rule; the message is the sentence that the platform wrote after it.
 *
 * @example
 * ```typescript
 * const invited = await admin.members().invite({ email, access }).resolve();
 * if (invited.isErr() && invited.unwrapErr() instanceof WaldeMemberError) {
 *   console.log(invited.unwrapErr().reason); // 'email-taken'
 * }
 * ```
 */
export class WaldeMemberError extends WaldeUserError {
  constructor(public readonly reason: WaldeMemberErrorReason, message: string, details?: Record<string, unknown>) {
    super(message, { ...(details ?? {}), reason });
    this.name = 'WaldeMemberError';
  }
}
