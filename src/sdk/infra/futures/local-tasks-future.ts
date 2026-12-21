import * as path from 'path';

import { Future, type Result, err, ok } from '@/std';

import { ReadLocalTriggers } from '@/sdk/domain/interactors/workspace/read-local-triggers';
import type { LocalTaskTriggers } from '@/sdk/domain/interactors/workspace/read-local-triggers';
import { APIS_RELATIVE_PATH, TASKS_RELATIVE_PATH } from '@/sdk/domain/interactors/workspace/task-directories';
import type { ICloudDescriptorRunner } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { listTaskFiles } from '@/sdk/infra/adapters/cloud-source-files';

/** What `localTasks()` needs: the workspace root, which holds `walde.json`. */
export interface LocalTasksParams {
  /** Absolute path to the project root (the folder containing walde.json). */
  readonly path: string;
}

/** The stores directory of a workspace, relative to its root: its cloud package is where the project's modules are evaluated from. */
const STORES_RELATIVE_PATH = 'dev/cloud/src/stores';

/**
 * The tasks of the workspace, as the push reads them:
 * `localTasks({ path }).triggers().resolve()` answers the triggers every
 * task declares, so a command that acts on a trigger locally knows which
 * exist before it asks the dev server for anything.
 */
export class LocalTasksFuture extends Future<LocalTasksFuture, never> {
  constructor(private readonly params: LocalTasksParams, private readonly runner: ICloudDescriptorRunner) {
    super({ parent: undefined as never });
  }

  triggers(): LocalTaskTriggersFuture {
    return new LocalTaskTriggersFuture(this.params, this.runner);
  }

  async resolve(): Promise<Result<LocalTasksFuture, never>> {
    return ok(this);
  }
}

/** The terminal future of `localTasks({ path }).triggers()`: the triggers of every task of the workspace, in task name order. */
export class LocalTaskTriggersFuture extends Future<readonly LocalTaskTriggers[], string> {
  constructor(private readonly params: LocalTasksParams, private readonly runner: ICloudDescriptorRunner) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<readonly LocalTaskTriggers[], string>> {
    const taskFiles = [
      ...await listTaskFiles(path.join(this.params.path, TASKS_RELATIVE_PATH)),
      ...await listTaskFiles(path.join(this.params.path, APIS_RELATIVE_PATH)),
    ];
    return await new ReadLocalTriggers(this.runner).execute({
      taskFiles,
      storesDirectoryPath: path.join(this.params.path, STORES_RELATIVE_PATH),
    });
  }
}
