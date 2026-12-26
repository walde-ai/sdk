import type { WaldeConfigurationError } from '@/sdk/domain/errors';

import { refuseWorkflowFile } from './workflow-refusal';

const WORKFLOW_FILE_EXTENSION = '.ts';
const VERSIONS_FILE_EXTENSION = '.versions.ts';

/** Whether a file of the workflows directory holds the version classes of the workflow beside it: `<workflow>.versions.ts`. */
export function isWorkflowVersionsFile(filePath: string): boolean {
  return filePath.endsWith(VERSIONS_FILE_EXTENSION);
}

/** Where the version classes of a workflow are, by the file of the workflow. */
export function versionsFileOfWorkflow(workflowFilePath: string): string {
  return `${workflowFilePath.slice(0, -WORKFLOW_FILE_EXTENSION.length)}${VERSIONS_FILE_EXTENSION}`;
}

/** The refusal of the first versions file that has no workflow beside it, or null. */
export function refuseVersionsWithoutWorkflow(
  { workflowFilePaths, versionsFilePaths }: { readonly workflowFilePaths: readonly string[]; readonly versionsFilePaths: readonly string[] },
): WaldeConfigurationError | null {
  const expected = new Set(workflowFilePaths.map(versionsFileOfWorkflow));
  const alone = versionsFilePaths.find((filePath) => !expected.has(filePath));
  if (alone === undefined) {
    return null;
  }
  const workflowFile = `${alone.split(/[\\/]/).pop()!.slice(0, -VERSIONS_FILE_EXTENSION.length)}${WORKFLOW_FILE_EXTENSION}`;
  return refuseWorkflowFile(alone, `has no workflow; create "${workflowFile}" beside it or delete the file.`);
}
