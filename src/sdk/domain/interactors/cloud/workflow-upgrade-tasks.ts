import { PUBLIC_CLOUD_API_AUTH_RULE } from '@/sdk/domain/entities/cloud-api-auth-rule';
import type { WorkflowSource } from '@/sdk/domain/entities/workflow/workflow-source';
import { WORKFLOW_UPGRADE_TASK_KIND, workflowUpgradeTaskNameOf } from '@/sdk/domain/entities/workflow/workflow-upgrade-task';
import { versionsFileOfWorkflow } from '@/sdk/domain/entities/workflow/workflow-versions-file';
import type { CloudWorkflowUpgrade, CloudWorkflowUpgradeTaskDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

/** An upgrade parses and copies one state of at most 1 MiB, and the workflow engine waits for it. */
const UPGRADE_RUNTIME = Object.freeze({ kind: 'dedicated', memoryMb: 256, timeoutSeconds: 10 } as const);

/** The upgrade function of a workflow, or none when nothing is older than its state of today. */
export function workflowUpgradesOf({ name, filePath, versions = [] }: WorkflowSource): readonly CloudWorkflowUpgrade[] {
  if (versions.length < 2) {
    return [];
  }
  return [{
    taskName: workflowUpgradeTaskNameOf(name),
    workflow: name,
    versionsFilePath: versionsFileOfWorkflow(filePath),
    exportNames: versions.map(({ exportName }) => exportName),
  }];
}

/**
 * The manifest entry of an upgrade function: a task that nothing triggers and
 * that may reach nothing. An `upgrade` answers the same state for the same
 * state every time, so it has no grant, no secret and no variable.
 */
export function workflowUpgradeTaskOf({ taskName }: CloudWorkflowUpgrade): CloudWorkflowUpgradeTaskDescriptor {
  return {
    name: taskName,
    kind: WORKFLOW_UPGRADE_TASK_KIND,
    triggers: [],
    permissions: [],
    auth: PUBLIC_CLOUD_API_AUTH_RULE,
    environment: [],
    runtime: UPGRADE_RUNTIME,
  };
}
