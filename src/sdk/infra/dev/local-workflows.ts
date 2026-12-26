import { readFile } from 'node:fs/promises';

import type { ProjectCaseCategories } from '@/sdk/domain/entities/case/case-categories-definition-reader';
import { type CompiledWorkflow, WORKFLOW_DEFINITION_API_VERSION } from '@/sdk/domain/entities/workflow/compiled-workflow';
import { findSharedCommand } from '@/sdk/domain/entities/workflow/shared-command';
import type { NamedStepClass, NamedTaskClass } from '@/sdk/domain/entities/workflow/workflow-definition-reader';
import { refuseVersionsWithoutWorkflow, versionsFileOfWorkflow } from '@/sdk/domain/entities/workflow/workflow-versions-file';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { CompileWorkflow } from '@/sdk/domain/interactors/cloud/compile-workflow';
import { readWorkflowModule } from '@/sdk/domain/interactors/cloud/read-workflow-module';
import { listWorkflowFiles, listWorkflowVersionsFiles } from '@/sdk/infra/adapters/cloud-source-files';

import { loadProjectModule } from './load-project-module';

/** What the workflows of a project are read against. */
export interface LocalWorkflowSources {
  /** The class of a step is one of these two lists, compared by identity. */
  readonly projectTasks: readonly NamedTaskClass[];
  readonly projectSteps: readonly NamedStepClass[];
  /** The class of the categories is the one of these, compared by identity. */
  readonly caseCategories: ProjectCaseCategories | null;
  /** After how many seconds the runtime of each task stops it, by the name of the task. */
  readonly taskTimeouts: ReadonlyMap<string, number>;
}

/** A workflow that would pass the push, with what its upgrade function is made of. */
export interface LoadedLocalWorkflow {
  readonly compiled: CompiledWorkflow;
  /** The text of the file with the version classes, or null without one. */
  readonly versionsText: string | null;
  /** The version classes, the newest first. Empty for a workflow without any. */
  readonly versions: readonly unknown[];
}

/**
 * The workflows of a project under `walde dev`: read and compiled as the push
 * reads and compiles them, so a workflow the push would refuse stops the
 * start with the same message.
 */
export class LocalWorkflows {
  private readonly compileWorkflow = new CompileWorkflow();

  constructor(private readonly workflowsDirectory: string) {}

  /** Compiles every workflow and prints the warnings of the push. */
  async load({ projectTasks, projectSteps, caseCategories, taskTimeouts }: LocalWorkflowSources): Promise<readonly LoadedLocalWorkflow[]> {
    const loaded: LoadedLocalWorkflow[] = [];
    const workflowFilePaths = await listWorkflowFiles(this.workflowsDirectory);
    const versionsFilePaths = await listWorkflowVersionsFiles(this.workflowsDirectory);
    const refusal = refuseVersionsWithoutWorkflow({ workflowFilePaths, versionsFilePaths });
    if (refusal !== null) {
      throw refusal;
    }
    for (const filePath of workflowFilePaths) {
      const module = await loadProjectModule(filePath);
      const versionsFilePath = versionsFileOfWorkflow(filePath);
      const hasVersions = versionsFilePaths.includes(versionsFilePath);
      const loadVersions = hasVersions ? await loadProjectModule(versionsFilePath) : () => ({});
      const source = readWorkflowModule(module, filePath, projectTasks, caseCategories, { projectSteps, definitionVersion: WORKFLOW_DEFINITION_API_VERSION, loadVersions });
      const compilation = this.compileWorkflow.execute({ source, taskTimeouts });
      if (!compilation.ok) {
        throw new WaldeConfigurationError(compilation.refusal, { file: filePath });
      }
      compilation.warnings.forEach((warning) => console.warn(warning));
      const exported = new Map(Object.entries(loadVersions()));
      loaded.push({
        compiled: compilation.workflow,
        versionsText: hasVersions ? await readFile(versionsFilePath, 'utf8') : null,
        versions: (source.versions ?? []).map(({ exportName }) => exported.get(exportName)),
      });
    }
    const shared = findSharedCommand(loaded.map(({ compiled }) => compiled));
    if (shared !== null) {
      throw new WaldeConfigurationError(shared.problem, { command: shared.command, workflows: shared.workflows });
    }
    return loaded;
  }
}
