import type { ProjectCaseCategories } from '@/sdk/domain/entities/case/case-categories-definition-reader';
import { problemOfEarlierCli } from '@/sdk/domain/entities/workflow/later-workflow-members';
import { type NamedStepClass, type NamedTaskClass, WorkflowDefinitionReader } from '@/sdk/domain/entities/workflow/workflow-definition-reader';
import type { WorkflowSource } from '@/sdk/domain/entities/workflow/workflow-source';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

/** What the CLI that compiles the workflow adds to the arguments of the first one that did. */
export interface CompilingCli {
  /** The step classes of the project, which such a CLI has loaded before the workflows. */
  readonly projectSteps: readonly NamedStepClass[];
  /** The version of the definitions it writes, which says what it can compile. */
  readonly definitionVersion: string;
  /**
   * Runs the versions file of the workflow and answers what it exports,
   * nothing for a workflow without the file. A CLI from before version classes
   * does not pass it, whichever definitions it writes.
   */
  readonly loadVersions?: () => object;
}

/** The first CLI with workflows. It says nothing of itself and knows no agent steps. */
const FIRST_CLI: CompilingCli = Object.freeze({ projectSteps: [], definitionVersion: '2026-12-25' });

/**
 * The workflow of a file as plain data. The push's generated descriptor entry
 * calls it inside the child process, after the tasks, the steps, and the case
 * categories have loaded, and writes what it answers as JSON; `CompileWorkflow`
 * checks it in the push itself.
 *
 * The entry comes from the CLI and this function from the project, so either
 * can be the older one. The first four arguments therefore keep their places,
 * and everything later is a member of `cli`, which an older CLI does not pass
 * and an older SDK ignores.
 */
export function readWorkflowModule(
  load: () => object,
  filePath: string,
  projectTasks: readonly NamedTaskClass[],
  caseCategories: ProjectCaseCategories | null,
  cli: CompilingCli = FIRST_CLI,
): WorkflowSource {
  const { projectSteps, definitionVersion, loadVersions } = cli;
  const source = new WorkflowDefinitionReader().fromModule(load, { filePath, projectTasks, projectSteps, caseCategories, loadVersions });
  const problem = problemOfEarlierCli(source, definitionVersion);
  if (problem !== null) {
    throw new WaldeConfigurationError(problem, { filePath });
  }
  return source;
}
