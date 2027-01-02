import { WaldeUserError } from './walde-user-error';

/** Every reason, in the order the docs list them. */
export const WORKFLOW_ERROR_REASONS = Object.freeze([
  'invalid-state',
  'state-too-large',
  'invalid-request',
  'invalid-version',
  'invalid-reason',
  'not-found',
  'version-not-found',
  'execution-not-found',
  'retired',
  'outdated-sdk',
  'request-reused',
  'run-ended',
  'already-paused',
  'not-paused',
  'run-active',
  'not-latest',
  'version-deleted',
  'busy',
  'step-in-progress',
  'already-current',
  'upgrade-failed',
  'upgrade-unavailable',
  'definition-unreadable',
  'version-not-run-by-steps',
  'version-already-blocked',
  'version-not-blocked',
  'version-blocked',
  'too-many-starts',
] as const);

/**
 * Why a run did not start, why an operation on it or on a version did nothing,
 * or why a workflow or a run could not be read.
 * Three are worth trying again as they are: `busy` and `upgrade-unavailable`
 * at once, and `too-many-starts` a minute later.
 */
export type WaldeWorkflowErrorReason = (typeof WORKFLOW_ERROR_REASONS)[number];

export function isWaldeWorkflowErrorReason(value: string): value is WaldeWorkflowErrorReason {
  return WORKFLOW_ERROR_REASONS.some((reason) => reason === value);
}

/** One rule of the state that a start breaks, by the path of the value. It never holds the value. */
export interface WaldeWorkflowIssue {
  readonly path: string;
  readonly message: string;
}

/**
 * A start of a workflow, a read of it or of its runs, or an operation on its
 * run or on a version of its tasks, that the platform refused.
 * Its message is the sentence of the platform. `issues` is empty unless the
 * state of a start is invalid.
 * Every field that the state does not declare is in it, and beside them the
 * first rule that is broken, so a corrected state can break another.
 *
 * @example
 * ```typescript
 * if (error instanceof WaldeWorkflowError && error.reason === 'invalid-state') {
 *   error.issues.forEach(({ path, message }) => console.error(path, message));
 * }
 * ```
 */
export class WaldeWorkflowError extends WaldeUserError {
  public readonly reason: WaldeWorkflowErrorReason;
  public readonly issues: readonly WaldeWorkflowIssue[];

  constructor(reason: WaldeWorkflowErrorReason, message: string, issues: readonly WaldeWorkflowIssue[] = [], details?: Record<string, unknown>) {
    super(message, { ...(details ?? {}), reason, issues });
    this.reason = reason;
    this.issues = issues;
  }
}
