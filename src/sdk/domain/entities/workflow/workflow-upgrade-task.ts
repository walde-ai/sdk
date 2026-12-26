/** The kind of the task that runs the `upgrade` functions of a workflow, in the deploy manifest. */
export const WORKFLOW_UPGRADE_TASK_KIND = 'workflow-upgrade' as const;

/** The name of that task. No file can take it, because the name of a file's task has no dot. */
export function workflowUpgradeTaskNameOf(workflow: string): string {
  return `${workflow}.upgrade`;
}
