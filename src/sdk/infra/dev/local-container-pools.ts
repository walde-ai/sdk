import { realpathSync } from 'fs';
import path from 'path';

import { readApiEnvironmentDeclarations, type EnvironmentDeclarer } from '@/sdk/domain/entities/environment';
import { describeProgramStart, FindProgramStarts } from '@/sdk/domain/interactors/cloud/find-program-starts';
import { planContainerPools } from '@/sdk/domain/interactors/cloud/plan-container-pools';
import { readApiPermissions } from '@/sdk/domain/interactors/cloud/read-api-permissions';
import type { IBundleBuilder } from '@/sdk/domain/ports/out/bundle-builder';
import type { CloudTaskRuntimeDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { findWorkspaceRootDirectory } from '@/sdk/infra/adapters/cloud-package-directory';

/** A loaded task that names a container pool. */
export interface LocalPoolTask {
  readonly name: string;
  readonly filePath: string;
  readonly instance: object;
}

/**
 * What `walde dev` says about the container pools of a project. It runs every
 * task in its own process, where neither the limits of a pool nor its refusal
 * of programs apply, so it groups the tasks as the push does, with its
 * refusals, and prints the push's warning about programs.
 */
export class LocalContainerPools {
  constructor(
    private readonly bundleBuilder: IBundleBuilder,
    private readonly siteId: string,
  ) {}

  /** Throws `WaldeConfigurationError` when two tasks declare one name with different settings. */
  async report(input: {
    readonly poolTasks: readonly LocalPoolTask[];
    /** The runtime of every loaded task, the pool tasks included. */
    readonly runtimes: ReadonlyMap<string, CloudTaskRuntimeDescriptor>;
  }): Promise<void> {
    if (input.poolTasks.length === 0) {
      return;
    }
    const groups = planContainerPools({
      tasks: [...input.runtimes].map(([name, runtime]) => {
        const instance = input.poolTasks.find((task) => task.name === name)?.instance;
        return instance === undefined
          ? { name, runtime, permissions: [] }
          : { name, runtime, permissions: readApiPermissions(instance), environment: readApiEnvironmentDeclarations(instance as EnvironmentDeclarer) };
      }),
    });
    for (const group of groups) {
      console.log(`Local runtime: ${group.pool} (container pool) lets ${group.tasks.join(', ')} share containers once deployed`);
    }
    await this.warnAboutPrograms(input.poolTasks);
  }

  /** Bundles the pool tasks to read their imports. A bundle that fails is the push's to report. */
  private async warnAboutPrograms(poolTasks: readonly LocalPoolTask[]): Promise<void> {
    const [{ filePath }] = poolTasks;
    try {
      const bundles = await this.bundleBuilder.build({
        siteId: this.siteId,
        tasks: poolTasks.map((task) => ({ name: task.name, kind: 'task', filePath: task.filePath })),
        userPoolFilePaths: [],
      });
      const findings = new FindProgramStarts().execute({
        bundles,
        poolTasks: new Set(poolTasks.map((task) => task.name)),
        projectRootPath: realpathSync(findWorkspaceRootDirectory(path.dirname(filePath)) ?? process.cwd()),
      });
      findings.forEach((finding) => console.warn(`Warning: ${describeProgramStart(finding)}`));
    } catch (error) {
      console.warn(`Warning: the imports of the tasks in container pools could not be checked: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      await this.bundleBuilder.discard().catch(() => undefined);
    }
  }
}
