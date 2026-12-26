import { formatIssueList } from './input-issues';
import type { WaldeInputIssue, WaldeInputSchema } from './task-input';

/**
 * The `outputSchema` of a task instance, or null for a task without one. A
 * task needs it to run as a step of a workflow. The push and the runtime both
 * ask here, so the platform sends a step only to a task that accepts it. The
 * instance comes from code nobody type-checked, so the member is not trusted.
 */
export function outputSchemaOf(instance: unknown): WaldeInputSchema<unknown> | null {
  const schema = (instance as { readonly outputSchema?: unknown } | null | undefined)?.outputSchema;
  if (typeof schema !== 'object' || schema === null || typeof (schema as { safeParse?: unknown }).safeParse !== 'function') {
    return null;
  }
  return schema as WaldeInputSchema<unknown>;
}

/** What a step answers for an output that its `outputSchema` refuses: the fields and the rules, never a value. */
export function refusedOutputMessage(issues: readonly WaldeInputIssue[]): string {
  const named = issues.map((issue) => (issue.path.length === 0 ? { ...issue, path: ['output'] } : issue));
  return `The step returned an output that outputSchema refuses: ${formatIssueList(named)}.`;
}
