import { WaldeCaseError, WaldeUserError, WaldeWorkflowError, isWaldeCaseErrorReason, isWaldeWorkflowErrorReason } from '@/sdk/domain/errors';
import type { WaldeWorkflowIssue } from '@/sdk/domain/errors';

const CASE_REFUSAL = /^case\/([a-z-]+):\s*([\s\S]*)$/;
const WORKFLOW_REFUSAL = /^workflow\/([a-z-]+):\s*([\s\S]*)$/;
/** `case/new-reason: The sentence.` */
const REFUSAL = /^[a-z]+\/[a-z-]+:\s*([\s\S]+)$/;

export interface CaseRefusal {
  /** `case/<reason>: <sentence>` or `workflow/<reason>: <sentence>`, if the platform wrote it. */
  readonly message: string;
  /** What the answer lists as issues, unchecked. */
  readonly issues: unknown;
  readonly details: Record<string, unknown>;
}

/** The error that a message `case/<reason>: <sentence>` of the platform stands for. Null for any other message, and for a reason this version does not know. */
export function caseErrorIn(message: string, details: Record<string, unknown>): WaldeCaseError | null {
  const match = CASE_REFUSAL.exec(message);
  if (match === null) {
    return null;
  }
  const [, reason, sentence] = match;
  return isWaldeCaseErrorReason(reason) ? new WaldeCaseError(reason, sentence.trim(), details) : null;
}

/** The error of a refusal by the case API: the case or the start of a workflow refused. Null as for `caseErrorIn`. */
export function caseApiErrorIn({ message, issues, details }: CaseRefusal): WaldeCaseError | WaldeWorkflowError | null {
  const match = WORKFLOW_REFUSAL.exec(message);
  if (match === null) {
    return caseErrorIn(message, details);
  }
  const [, reason, sentence] = match;
  return isWaldeWorkflowErrorReason(reason) ? new WaldeWorkflowError(reason, sentence.trim(), issuesIn(issues), details) : null;
}

/** The error of a refusal whose reason this version does not know. Null for a message that is no refusal. */
export function unknownRefusalIn(message: string, details: Record<string, unknown>): WaldeUserError | null {
  const [, sentence] = REFUSAL.exec(message) ?? [];
  return sentence === undefined ? null : new WaldeUserError(sentence.trim(), { ...details, serverMessage: message });
}

function issuesIn(issues: unknown): readonly WaldeWorkflowIssue[] {
  return Array.isArray(issues) ? issues.map(({ path, message }) => ({ path: String(path), message: String(message) })) : [];
}
