import path from 'path';

import { Result, err, ok } from '@/std';

import { buildCloudApiAuthSummary } from '@/sdk/domain/entities/cloud-api-auth-summary';
import type { EnvironmentEntryKind } from '@/sdk/domain/entities/environment';
import { CloudDeployResult } from '@/sdk/domain/entities/cloud-deploy-result';
import { WaldeError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import type { IBundleBuilder } from '@/sdk/domain/ports/out/bundle-builder';
import type { CloudTaskDescriptor, CloudTaskSourceFile } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { IDeployBucketCredentialsProvider } from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import type { IDeployBucketUploader } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import type { ICloudApiDeployTrigger } from '@/sdk/domain/ports/out/cloud-api-deploy-trigger';
import type { SiteEnvironmentRepository } from '@/sdk/domain/ports/out/site-environment-repository';
import { ReadCloudDescriptor } from '@/sdk/domain/interactors/cloud/read-cloud-descriptor';

export interface PushCloudTasksInput {
  siteId: string;
  /** The task files of the push, each with the directory kind it was read from; empty when the project holds none. */
  taskFiles: readonly CloudTaskSourceFile[];
  /** The store files of the stores directory; empty when the directory is missing. */
  storeFilePaths: readonly string[];
  /** The user pool files of the user-pools directory; empty when the directory is missing. */
  userPoolFilePaths: readonly string[];
  /**
   * The stores directory, existing or not. Its cloud package is where the
   * project's modules are evaluated from.
   */
  storesDirectoryPath: string;
}

/**
 * `PushCloudTasks` carries the cloud code of a site to the platform.
 *
 * It has three sources of input beside the site: the task files, the stores
 * directory and the user pool files. The descriptor comes first — the project's modules are read
 * once, and a module that breaks a rule of the authoring surface stops the
 * push before any bundle is built — then one Lambda bundle is built per
 * task, the bundles are uploaded with the store and user pool lists, each task's
 * kind, triggers, grants, auth rule and environment declarations, and the
 * asynchronous deploy is triggered. After the trigger is accepted the push
 * reads the site's environment once and fills `unconfiguredRequired`, and
 * summarizes every API's auth rule.
 */
export class PushCloudTasks {
  constructor(
    private readonly bundleBuilder: IBundleBuilder,
    private readonly credentialsProvider: IDeployBucketCredentialsProvider,
    private readonly uploader: IDeployBucketUploader,
    private readonly deployTrigger: ICloudApiDeployTrigger,
    private readonly descriptorReader: ReadCloudDescriptor,
    private readonly siteEnvironmentRepo?: SiteEnvironmentRepository,
  ) {}

  async execute(input: PushCloudTasksInput): Promise<Result<CloudDeployResult, WaldeError>> {
    try {
      const descriptor = await this.descriptorReader.execute({
        taskFilePaths: input.taskFiles,
        storeFilePaths: [...input.storeFilePaths],
        userPoolFilePaths: [...input.userPoolFilePaths],
        storesDirectoryPath: input.storesDirectoryPath,
      });
      const bundles = await this.bundleBuilder.build({
        siteId: input.siteId,
        tasks: this.bundleTasksOf(descriptor.tasks, input.taskFiles),
        userPoolFilePaths: [...input.userPoolFilePaths],
      });
      const credentials = await this.credentialsProvider.request(input.siteId);
      const uploaded = await this.uploader.upload({
        bundles,
        credentials,
        stores: descriptor.stores,
        userPools: descriptor.userPools,
        tasks: descriptor.tasks,
      });
      const result = await this.deployTrigger.trigger({
        siteId: input.siteId,
        manifestEtag: uploaded.manifestEtag,
      });
      const unconfiguredRequired = await this.readUnconfiguredRequired(input.siteId, descriptor.tasks);
      const defaultPool = descriptor.userPools.find((pool) => pool.default)?.name ?? '';
      const authSummary = buildCloudApiAuthSummary({
        defaultPool,
        apis: descriptor.tasks
          .filter((task) => task.kind === 'api')
          .map((task) => ({ name: task.name, auth: task.auth })),
      });
      return ok({
        ...result,
        warnings: [...result.warnings, ...descriptor.warnings],
        unconfiguredRequired,
        authSummary,
      });
    } catch (error) {
      if (error instanceof WaldeError) {
        return err(error);
      }
      return err(new WaldeUnexpectedError('Cloud code push failed', error as Error));
    }
  }

  /**
   * What the bundle builder needs per task: its file beside the name and
   * the kind the descriptor read. A descriptor entry without its file is a
   * broken push, not a task without a bundle.
   */
  private bundleTasksOf(tasks: readonly CloudTaskDescriptor[], taskFiles: readonly CloudTaskSourceFile[]): readonly { name: string; kind: 'task' | 'api'; filePath: string }[] {
    return tasks.map((task) => {
      const file = taskFiles.find((candidate) => path.parse(candidate.filePath).name === task.name);
      if (file === undefined) {
        throw new WaldeUnexpectedError(
          `No task file matches the descriptor entry "${task.name}"`,
          new Error(`The descriptor names the task "${task.name}" and the push holds no file for it.`),
          { taskName: task.name },
        );
      }
      return { name: task.name, kind: task.kind, filePath: file.filePath };
    });
  }

  /**
   * After the trigger is accepted the push reads the site's environment once
   * and names every required declaration without a configured value of the
   * declared kind. A read that fails (for example a deployToken without
   * `home.environment.list`) answers the empty list: a warning must never
   * fail a push that succeeded.
   */
  private async readUnconfiguredRequired(
    siteId: string,
    tasks: readonly CloudTaskDescriptor[],
  ): Promise<string[]> {
    const requiredByName = new Map<string, EnvironmentEntryKind>();
    for (const task of tasks) {
      for (const declaration of task.environment ?? []) {
        if (declaration.required) {
          requiredByName.set(declaration.name, declaration.kind);
        }
      }
    }
    if (requiredByName.size === 0 || this.siteEnvironmentRepo === undefined) {
      return [];
    }

    let configuredKinds: Map<string, EnvironmentEntryKind>;
    try {
      const environment = await this.siteEnvironmentRepo.get(siteId);
      configuredKinds = new Map<string, EnvironmentEntryKind>();
      for (const entry of environment.entries) {
        if (entry.configured) {
          configuredKinds.set(entry.name, entry.kind);
        }
      }
    } catch {
      return [];
    }

    return [...requiredByName.entries()]
      .filter(([name, kind]) => configuredKinds.get(name) !== kind)
      .map(([name]) => name)
      .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  }
}
