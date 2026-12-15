import * as path from 'path';

import { Result } from '@/std';

import { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';

import { APIS_RELATIVE_PATH, TASKS_RELATIVE_PATH } from './task-directories';
import type { ScaffoldTaskDirectory } from './task-directories';
import type { ScaffoldTaskResult } from './scaffold-task';
import { ScaffoldTask } from './scaffold-task';

export interface ScaffoldApiParams {
  /** PascalCase class name, e.g. "MyApi" */
  name: string;
  /** Absolute path to the project root (contains walde.json) */
  targetPath: string;
}

/**
 * The directory `walde api create` writes to. A workspace that already holds
 * the legacy APIs directory and no tasks directory keeps receiving its
 * handlers there, so a project created before tasks existed needs no move;
 * every other workspace gets the canonical tasks directory.
 */
export async function selectApiTaskDirectory(
  scaffoldingRepo: IScaffoldingRepo,
  targetPath: string,
): Promise<ScaffoldTaskDirectory> {
  const tasksDirectoryExists = await scaffoldingRepo.fileExists(path.join(targetPath, TASKS_RELATIVE_PATH));
  if (tasksDirectoryExists) {
    return 'tasks';
  }
  const apisDirectoryExists = await scaffoldingRepo.fileExists(path.join(targetPath, APIS_RELATIVE_PATH));
  return apisDirectoryExists ? 'apis' : 'tasks';
}

/**
 * `ScaffoldApi` is the scaffolder `walde api create` reached while every
 * task was a Cloud API. It scaffolds an API task through `ScaffoldTask`,
 * choosing the directory by what the workspace already holds, so the legacy
 * command produces the same files the canonical one does.
 */
export class ScaffoldApi {
  private readonly scaffoldTask: ScaffoldTask;

  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {
    this.scaffoldTask = new ScaffoldTask(scaffoldingRepo);
  }

  async execute(params: ScaffoldApiParams): Promise<Result<ScaffoldTaskResult, string>> {
    const directory = await selectApiTaskDirectory(this.scaffoldingRepo, params.targetPath);
    return await this.scaffoldTask.execute({
      name: params.name,
      kind: 'api',
      targetPath: params.targetPath,
      directory,
    });
  }
}
