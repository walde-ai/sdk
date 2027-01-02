import { WaldeUserError } from './walde-user-error';

/** Every reason, in the order of docs/sdk/user-pools.md. */
export const WALDE_SITE_USER_ACCOUNT_ERROR_REASONS = Object.freeze(['user-not-found', 'user-not-usable', 'no-agent', 'channel-not-available', 'account-not-found', 'rate-limited'] as const);

/** Why a call on the linked accounts of a pool user was refused: the `site-user-account/<reason>` of the platform without its prefix. */
export type WaldeSiteUserAccountErrorReason = (typeof WALDE_SITE_USER_ACCOUNT_ERROR_REASONS)[number];

/** Whether a string is one of {@link WALDE_SITE_USER_ACCOUNT_ERROR_REASONS}. */
export function isWaldeSiteUserAccountErrorReason(value: string): value is WaldeSiteUserAccountErrorReason {
  return (WALDE_SITE_USER_ACCOUNT_ERROR_REASONS as readonly string[]).includes(value);
}

/**
 * A call on the linked accounts of a pool user that was refused. Nothing was
 * changed. `reason` names the rule, and the message is a sentence for a person.
 *
 * @example
 * ```typescript
 * const code = await this.cloud().userPool(MembersUserPool).user({ id }).linkedAccounts().createCode({ channel: 'whatsapp' }).resolve();
 * if (code.isErr() && code.unwrapErr() instanceof WaldeSiteUserAccountError) {
 *   console.log(code.unwrapErr().reason); // 'no-agent'
 * }
 * ```
 */
export class WaldeSiteUserAccountError extends WaldeUserError {
  /** 0 when waiting does not help. */
  readonly retryAfterSeconds: number;

  constructor(public readonly reason: WaldeSiteUserAccountErrorReason, message: string, details: Record<string, unknown> = {}) {
    super(message, { ...details, reason });
    this.name = 'WaldeSiteUserAccountError';
    this.retryAfterSeconds = typeof details.retryAfterSeconds === 'number' ? details.retryAfterSeconds : 0;
  }
}
