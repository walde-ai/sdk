import { WaldeUserError } from './walde-user-error';

/**
 * An answer to the question before the start of a workflow that has started
 * nothing. The message is the platform's sentence for the person, in the
 * language of their profile.
 *
 * `code` names the reason, such as `workflow-request/closed` for a question
 * that no longer counts, or `workflow/too-many-starts`. A newer platform can
 * send one that this version does not know.
 */
export class WaldeWorkflowRequestError extends WaldeUserError {
  constructor(public readonly code: string, message: string, details?: Record<string, unknown>) {
    super(message, { ...(details ?? {}), code });
    this.name = 'WaldeWorkflowRequestError';
  }
}
