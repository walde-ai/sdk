import { WaldeConfigurationError } from '@/sdk/domain/errors';

import { unknownToCli } from './later-workflow-members';
import { WaldeWorkflow, type WaldeWorkflowClass } from './walde-workflow';
import type { WaldeWorkflowVersionClass } from './walde-workflow-version';
import { MAX_WORKFLOW_VERSION_CLASSES } from './workflow-limits';
import { refuseWorkflowFile, workflowLimitRefusal } from './workflow-refusal';
import type { WorkflowVersionSource } from './workflow-source';
import { readStateSchema } from './workflow-state-schema-reader';
import { isWaldeWorkflowVersionChain } from './workflow-version-chain';

/** The version classes of a workflow. */
export interface WorkflowVersions {
  /** The newest one, which describes the state of today. */
  readonly current: WaldeWorkflowVersionClass;
  /** All of them as plain data, the newest first. */
  readonly sources: readonly WorkflowVersionSource[];
}

export interface WorkflowVersionsFile {
  readonly filePath: string;
  /** The name of the workflow. */
  readonly name: string;
  /** What the versions file of the workflow exports, or null for a CLI that knows no version classes. */
  readonly versionsModule: object | null;
}

/** The version classes that a workflow declares, or null for one with a single `stateSchema`. */
export function readWorkflowVersions({ versions, stateSchema }: WaldeWorkflowClass, { filePath, name, versionsModule }: WorkflowVersionsFile): WorkflowVersions | null {
  if (versions === WaldeWorkflow.versions) {
    return null;
  }
  if (versionsModule === null) {
    throw new WaldeConfigurationError(unknownToCli('The workflow declares versions'), { filePath });
  }
  if (stateSchema !== undefined) {
    throw refuseWorkflowFile(filePath, 'declares both stateSchema and versions; the state schema belongs to the first version class.');
  }
  if (!isWaldeWorkflowVersionChain(versions)) {
    throw refuseWorkflowFile(filePath, 'declares versions that are not built with WaldeWorkflow.versions(...).');
  }
  if (versions.length > MAX_WORKFLOW_VERSION_CLASSES) {
    throw new WaldeConfigurationError(workflowLimitRefusal(filePath, versions.length, { of: 'versions', max: MAX_WORKFLOW_VERSION_CLASSES }), { filePath });
  }
  // The function that runs `upgrade` is bundled from the versions file alone.
  const exportNames = new Map<unknown, string>(Object.entries(versionsModule).map(([exportName, value]) => [value, exportName]));
  const sources = versions.map((versionClass): WorkflowVersionSource => {
    const { version, stateSchema: schema, renamedSteps } = versionClass;
    const exportName = exportNames.get(versionClass);
    if (exportName === undefined) {
      throw refuseWorkflowFile(filePath, `uses the version class "${(versionClass as unknown as { readonly name: string }).name}", which "${name}.versions.ts" does not export.`);
    }
    return { version, exportName, stateSchema: readStateSchema(schema, { filePath, version }), renamedSteps: { ...renamedSteps } };
  });
  return { current: versions[0], sources };
}
