import { WaldeUserError } from './walde-user-error';

/** Every reason, in the order the docs list them. */
export const CASE_ERROR_REASONS = Object.freeze([
  'invalid-request',
  'invalid-assignee',
  'invalid-status',
  'invalid-resolution',
  'invalid-reason',
  'invalid-title',
  'invalid-tag',
  'invalid-comment',
  'invalid-change',
  'invalid-file',
  'unknown-category',
  // These two and `too-many-requests` are answered to cloud code alone.
  'grant-missing',
  'own-case',
  'not-your-comment',
  'not-found',
  'file-not-found',
  'upload-not-found',
  'comment-not-found',
  'execution-not-found',
  'attempt-not-found',
  'payload-not-found',
  'call-not-found',
  'deletion-not-found',
  'execution-active',
  'already-resolved',
  'not-resolved',
  'already-taken',
  'assignee-required',
  'too-many-tags',
  'too-many-files',
  // The account uploaded what it can in one day. Uploads work again at 00:00 UTC.
  'upload-limit',
  'busy',
  'too-many-requests',
  // The case API never answers these two: they are about the posts and the files of a step.
  'too-many-posts',
  'step-ended',
] as const);

/**
 * Why an operation on a case was refused. `not-found` also stands for a case
 * of another site. After `execution-active`, `already-resolved` and the
 * other rules about the state of a case, read the case again: somebody else
 * changed it. Only `busy` is worth trying again as it is.
 */
export type WaldeCaseErrorReason = (typeof CASE_ERROR_REASONS)[number];

export function isWaldeCaseErrorReason(value: string): value is WaldeCaseErrorReason {
  return CASE_ERROR_REASONS.some((reason) => reason === value);
}

/**
 * An operation on a case that the platform refused. Its message is the
 * sentence of the platform. A missing permission is no such error: it stays
 * a `WaldeAuthenticationError`.
 *
 * @example
 * ```typescript
 * throw new WaldeCaseError('already-resolved', 'This case is resolved. Reopen it first.');
 * ```
 */
export class WaldeCaseError extends WaldeUserError {
  public readonly reason: WaldeCaseErrorReason;

  constructor(reason: WaldeCaseErrorReason, message: string, details?: Record<string, unknown>) {
    super(message, { ...(details ?? {}), reason });
    this.reason = reason;
  }
}
