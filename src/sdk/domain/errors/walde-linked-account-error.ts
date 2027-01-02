import { WaldeUserError } from './walde-user-error';

/** Every reason, in the order of docs/api/linked-accounts.md. */
export const WALDE_LINKED_ACCOUNT_ERROR_REASONS = Object.freeze(['invalid-policy', 'project-not-found', 'agent-not-reachable', 'exceeds-own-access', 'not-found', 'changed'] as const);

/** Why a request on a linked account was refused: the `linked-account/<reason>` of the routes without its prefix. */
export type WaldeLinkedAccountErrorReason = (typeof WALDE_LINKED_ACCOUNT_ERROR_REASONS)[number];

/** Whether a string is one of {@link WALDE_LINKED_ACCOUNT_ERROR_REASONS}. */
export function isWaldeLinkedAccountErrorReason(value: string): value is WaldeLinkedAccountErrorReason {
  return (WALDE_LINKED_ACCOUNT_ERROR_REASONS as readonly string[]).includes(value);
}

/**
 * A request on a linked account that the platform refused. `reason` names the
 * rule; the message is the sentence the platform wrote after it.
 *
 * @example
 * ```typescript
 * const set = await admin.linkedAccount({ channel, accountId }).setDefaultAgent({ projectId, profile: 'orders', policy: 'open' }).resolve();
 * if (set.isErr() && set.unwrapErr() instanceof WaldeLinkedAccountError) {
 *   console.log(set.unwrapErr().reason); // 'agent-not-reachable'
 * }
 * ```
 */
export class WaldeLinkedAccountError extends WaldeUserError {
  constructor(public readonly reason: WaldeLinkedAccountErrorReason, message: string, details: Record<string, unknown> = {}) {
    super(message, { ...details, reason });
    this.name = 'WaldeLinkedAccountError';
  }
}
