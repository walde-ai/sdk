import { Result, err, ok } from '@/std';

import type {
  CloudDescriptorRunOutput,
  CloudTaskSourceFile,
  ICloudDescriptorRunner,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';

/**
 * One trigger of a task of the workspace, as the push reads it: a schedule
 * under its id, or an event under its id and the event name it subscribes to.
 */
export interface LocalTaskTrigger {
  readonly id: string;
  readonly kind: 'schedule' | 'event';
  /** An event trigger alone: the event name it subscribes to. */
  readonly eventName?: string;
}

/** The triggers of one task of the workspace. */
export interface LocalTaskTriggers {
  readonly taskName: string;
  readonly triggers: readonly LocalTaskTrigger[];
}

export interface ReadLocalTriggersInput {
  /** The task files of the workspace's task directories, each with its directory kind. */
  readonly taskFiles: readonly CloudTaskSourceFile[];
  /** The stores directory, existing or not, whose cloud package is the modules' working directory. */
  readonly storesDirectoryPath: string;
}

/**
 * `ReadLocalTriggers`: the triggers the tasks of a workspace declare, read
 * the way the push reads them — the project's modules evaluated through the
 * descriptor runner, under the authoring surface's rules. It is how the
 * commands that act on a trigger locally know which exist before they ask
 * the dev server for anything: `walde event emit` refuses a name nothing
 * subscribes to before any request.
 */
export class ReadLocalTriggers {
  constructor(private readonly runner: ICloudDescriptorRunner) {}

  async execute(input: ReadLocalTriggersInput): Promise<Result<readonly LocalTaskTriggers[], string>> {
    let output: CloudDescriptorRunOutput;
    try {
      output = await this.runner.run({
        taskFilePaths: input.taskFiles,
        storeFilePaths: [],
        userPoolFilePaths: [],
        storesDirectoryPath: input.storesDirectoryPath,
      });
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
    if (output.failures.length > 0) {
      const [first] = output.failures;
      return err(`The cloud code cannot be read. ${first.message}`);
    }
    const tasks: LocalTaskTriggers[] = output.tasks
      .map((task) => ({
        taskName: task.name,
        triggers: task.triggers
          .filter((trigger) => (trigger.kind === 'schedule' || trigger.kind === 'event') && 'id' in trigger)
          .map((trigger) => Object.freeze({
            id: 'id' in trigger ? trigger.id : '',
            kind: trigger.kind as 'schedule' | 'event',
            ...('name' in trigger && typeof trigger.name === 'string' ? { eventName: trigger.name } : {}),
          })),
      }))
      .sort((left, right) => (left.taskName < right.taskName ? -1 : left.taskName > right.taskName ? 1 : 0));
    return ok(tasks.map((task) => Object.freeze({ ...task, triggers: Object.freeze([...task.triggers]) })));
  }
}
