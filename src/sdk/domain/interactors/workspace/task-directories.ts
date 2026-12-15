/**
 * The directories a task file can live in: the canonical one, or the legacy
 * one the first Cloud APIs were written to.
 */
export type ScaffoldTaskDirectory = 'tasks' | 'apis';

export const TASKS_RELATIVE_PATH = 'dev/cloud/src/tasks';
export const APIS_RELATIVE_PATH = 'dev/cloud/src/apis';
export const CONTRACTS_RELATIVE_PATH = 'dev/cloud/src/contracts';

/** The directory, relative to the project root, a task directory kind names. */
export function relativeDirectoryOf(directory: ScaffoldTaskDirectory): string {
  if (directory === 'tasks') {
    return TASKS_RELATIVE_PATH;
  }
  if (directory === 'apis') {
    return APIS_RELATIVE_PATH;
  }
  throw new Error(`Unknown task directory: ${String(directory)}`);
}

/** The barrel file of a task directory: the Walde-managed index that exports every task. */
export function barrelRelativePathOf(directory: ScaffoldTaskDirectory): string {
  return `${relativeDirectoryOf(directory)}/index.ts`;
}
