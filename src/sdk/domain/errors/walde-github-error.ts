import { WaldeUserError } from './walde-user-error';

/**
 * Why a GitHub integration request was refused (spec
 * issues/2026-12-18-github-integration, spec-02): the `github/<reason>`
 * codes of the routes without their prefix.
 */
export type WaldeGithubErrorReason =
  | 'branch-exists'
  | 'repository-exists'
  | 'no-access'
  | 'already-connected'
  | 'not-connected'
  | 'authorization-required'
  | 'installation-not-yours'
  | 'invalid-state'
  | 'invalid-branch'
  | 'invalid-name'
  | 'unsupported-repository-host'
  | 'not-configured';

/** Every reason, in the order of the spec's list. */
export const WALDE_GITHUB_ERROR_REASONS: readonly WaldeGithubErrorReason[] = Object.freeze([
  'branch-exists',
  'repository-exists',
  'no-access',
  'already-connected',
  'not-connected',
  'authorization-required',
  'installation-not-yours',
  'invalid-state',
  'invalid-branch',
  'invalid-name',
  'unsupported-repository-host',
  'not-configured',
]);

/** Whether a string is one of {@link WALDE_GITHUB_ERROR_REASONS}. */
export function isWaldeGithubErrorReason(value: string): value is WaldeGithubErrorReason {
  return (WALDE_GITHUB_ERROR_REASONS as readonly string[]).includes(value);
}

/**
 * A GitHub integration request the platform refused. `reason` names the
 * rule; the message is the sentence the platform wrote after the code.
 *
 * @example
 * ```typescript
 * const connected = await admin.project({ id }).github().connect({ ... }).resolve();
 * if (connected.isErr() && connected.unwrapErr() instanceof WaldeGithubError) {
 *   console.log(connected.unwrapErr().reason); // 'branch-exists'
 * }
 * ```
 */
export class WaldeGithubError extends WaldeUserError {
  public readonly reason: WaldeGithubErrorReason;

  constructor(reason: WaldeGithubErrorReason, message: string, details?: Record<string, unknown>) {
    super(message, { ...(details ?? {}), reason });
    this.name = 'WaldeGithubError';
    this.reason = reason;
  }
}
