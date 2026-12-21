import path from 'path';

import { Result, err, ok } from '@/std';

import { buildCloudApiAuthSummary } from '@/sdk/domain/entities/cloud-api-auth-summary';
import type { EnvironmentEntryKind } from '@/sdk/domain/entities/environment';
import { CloudDeployResult, type CloudDeployTriggerSummaryRow } from '@/sdk/domain/entities/cloud-deploy-result';
import { describeSchedule } from '@/sdk/domain/entities/schedule';
import { WaldeError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import type { IBundleBuilder } from '@/sdk/domain/ports/out/bundle-builder';
import type { CloudApiEnvironmentDeclaration } from '@/sdk/domain/entities/environment';
import type { BundleTaskInput } from '@/sdk/domain/ports/out/bundle-builder';
import type {
  CloudPresetApiSource,
  CloudTaskDescriptor,
  CloudTaskSourceFile,
  CloudTaskTriggerDescriptor,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { IDeployBucketCredentialsProvider } from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import type { IDeployBucketUploader } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import type { ICloudApiDeployTrigger } from '@/sdk/domain/ports/out/cloud-api-deploy-trigger';
import type { SiteEnvironmentRepository } from '@/sdk/domain/ports/out/site-environment-repository';
import { ReadCloudDescriptor, userPoolEnvironmentDeclarations } from '@/sdk/domain/interactors/cloud/read-cloud-descriptor';
import { AwaitCloudDeployOutcome } from '@/sdk/domain/interactors/cloud/await-cloud-deploy-outcome';
import { EMPTY_CLOUD_DEPLOY_CHANGES } from '@/sdk/domain/entities/cloud-deploy-changes';

/**
 * The warning of a push whose platform cannot report the deploy's outcome
 * (an API without the deploy status route): the deploy was accepted, and the
 * push succeeds as it did before the route existed.
 */
export const UNCONFIRMED_DEPLOY_WARNING =
  'The platform accepted the cloud code deploy, but this platform version cannot report its outcome, so this push cannot confirm the code was applied. If the site does not change, check the store and user pool declarations and push again.';

export interface PushCloudTasksInput {
  siteId: string;
  /** The task files of the push, each with the directory kind it was read from; empty when the project holds none. */
  taskFiles: readonly CloudTaskSourceFile[];
  /** The store files of the stores directory; empty when the directory is missing. */
  storeFilePaths: readonly string[];
  /** The user pool files of the user-pools directory; empty when the directory is missing. */
  userPoolFilePaths: readonly string[];
  /** The chart files of the charts directory; absent or empty when the directory is missing. */
  chartFilePaths?: readonly string[];
  /** The ledger files of the ledgers directory; absent or empty when the directory is missing. */
  ledgerFilePaths?: readonly string[];
  /** The file store files of the files directory; absent or empty when the directory is missing. */
  fileFilePaths?: readonly string[];
  /** The preset files of the presets directory; empty, or absent, when the directory is missing. */
  presetFilePaths?: readonly string[];
  /**
   * The stores directory, existing or not. Its cloud package is where the
   * project's modules are evaluated from.
   */
  storesDirectoryPath: string;
}

/**
 * The preset files to pass on, only when the project has some, so a project
 * without presets reads and bundles exactly as it did.
 */
function presetFilePathsOf(input: { presetFilePaths?: readonly string[] }): { presetFilePaths?: string[] } {
  return input.presetFilePaths !== undefined && input.presetFilePaths.length > 0
    ? { presetFilePaths: [...input.presetFilePaths] }
    : {};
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
 * asynchronous deploy is triggered. The push then waits for the deploy's
 * terminal outcome (`AwaitCloudDeployOutcome`): a refused or failed deploy,
 * or one with no outcome within the wait, is an error of the push, never a
 * success. On a platform without the deploy status route the push succeeds
 * with `UNCONFIRMED_DEPLOY_WARNING`, as it did before the route existed.
 * After the deploy completes the push reads the site's environment
 * once and fills `unconfiguredRequired`, and summarizes every API's auth rule.
 */
export class PushCloudTasks {
  constructor(
    private readonly bundleBuilder: IBundleBuilder,
    private readonly credentialsProvider: IDeployBucketCredentialsProvider,
    private readonly uploader: IDeployBucketUploader,
    private readonly deployTrigger: ICloudApiDeployTrigger,
    private readonly deployOutcome: AwaitCloudDeployOutcome,
    private readonly descriptorReader: ReadCloudDescriptor,
    private readonly siteEnvironmentRepo?: SiteEnvironmentRepository,
  ) {}

  async execute(input: PushCloudTasksInput): Promise<Result<CloudDeployResult, WaldeError>> {
    try {
      const descriptor = await this.descriptorReader.execute({
        taskFilePaths: input.taskFiles,
        storeFilePaths: [...input.storeFilePaths],
        userPoolFilePaths: [...input.userPoolFilePaths],
        chartFilePaths: [...(input.chartFilePaths ?? [])],
        ledgerFilePaths: [...(input.ledgerFilePaths ?? [])],
        fileFilePaths: [...(input.fileFilePaths ?? [])],
        ...presetFilePathsOf(input),
        storesDirectoryPath: input.storesDirectoryPath,
      });
      const bundles = await this.bundleBuilder.build({
        siteId: input.siteId,
        tasks: this.bundleTasksOf(descriptor.tasks, input.taskFiles, descriptor.presetApis ?? []),
        userPoolFilePaths: [...input.userPoolFilePaths],
        ...presetFilePathsOf(input),
      });
      const credentials = await this.credentialsProvider.request(input.siteId);
      const uploaded = await this.uploader.upload({
        bundles,
        credentials,
        stores: descriptor.stores,
        charts: descriptor.charts,
        ledgers: descriptor.ledgers,
        files: descriptor.files,
        userPools: descriptor.userPools,
        tasks: descriptor.tasks,
      });
      const triggered = await this.deployTrigger.trigger({
        siteId: input.siteId,
        manifestEtag: uploaded.manifestEtag,
      });
      const outcome = await this.deployOutcome.execute({ siteId: input.siteId, deployId: triggered.deployId });
      const outcomeWarnings = outcome.state === 'unconfirmed' ? [UNCONFIRMED_DEPLOY_WARNING] : [];
      const unconfiguredRequired = await this.readUnconfiguredRequired(input.siteId, [
        ...descriptor.tasks,
        ...descriptor.userPools.map((pool) => ({ environment: userPoolEnvironmentDeclarations(pool) })),
      ]);
      const defaultPool = descriptor.userPools.find((pool) => pool.default)?.name ?? '';
      const authSummary = buildCloudApiAuthSummary({
        defaultPool,
        apis: descriptor.tasks
          .filter((task) => task.kind === 'api')
          .map((task) => ({ name: task.name, auth: task.auth })),
      });
      return ok({
        deployId: triggered.deployId,
        deployState: outcome.state === 'completed' ? 'completed' : 'unconfirmed',
        changes: outcome.state === 'completed' && outcome.changes !== undefined
          ? { ...outcome.changes }
          : { ...EMPTY_CLOUD_DEPLOY_CHANGES },
        created: [],
        updated: [],
        deleted: [],
        warnings: [...outcomeWarnings, ...descriptor.warnings],
        unconfiguredRequired,
        authSummary,
        triggerSummary: this.triggerSummaryOf(descriptor.tasks),
      });
    } catch (error) {
      if (error instanceof WaldeError) {
        return err(error);
      }
      return err(new WaldeUnexpectedError('Cloud code push failed', error as Error));
    }
  }

  /**
   * One row per trigger the pushed tasks declare: the summary the push
   * prints after the auth summary, and the platform's own description of
   * what it will do. The rows are sorted by task name, then by kind with
   * the schedule rows before the event rows, then by trigger id: the
   * descriptor is sorted by task name, and the triggers of a task are
   * sorted here. A schedule's description is its sentence; an event's is
   * the name of the event it subscribes to.
   */
  private triggerSummaryOf(tasks: readonly CloudTaskDescriptor[]): CloudDeployTriggerSummaryRow[] {
    return tasks
      .flatMap((task) => task.triggers
        .filter((trigger): trigger is Extract<CloudTaskTriggerDescriptor, { kind: 'schedule' | 'event' }> => trigger.kind === 'schedule' || trigger.kind === 'event')
        .map((trigger) => Object.freeze({
          taskName: task.name,
          triggerId: trigger.id,
          kind: trigger.kind,
          description: trigger.kind === 'schedule' ? describeSchedule(trigger.schedule) : trigger.name,
        })))
      .sort((left, right) => left.taskName !== right.taskName
        ? (left.taskName < right.taskName ? -1 : 1)
        : left.kind !== right.kind
          ? (left.kind === 'schedule' ? -1 : 1)
          : (left.triggerId !== right.triggerId ? (left.triggerId < right.triggerId ? -1 : 1) : 0));
  }

  /**
   * What the bundle builder needs per task: its file beside the name and
   * the kind the descriptor read, and for a preset API the preset and the
   * key it is built from. A descriptor entry without its file is a broken
   * push, not a task without a bundle.
   */
  private bundleTasksOf(
    tasks: readonly CloudTaskDescriptor[],
    taskFiles: readonly CloudTaskSourceFile[],
    presetApis: readonly CloudPresetApiSource[],
  ): readonly BundleTaskInput[] {
    return tasks.map((task): BundleTaskInput => {
      const presetApi = presetApis.find((candidate) => candidate.name === task.name);
      if (presetApi !== undefined) {
        return {
          name: task.name,
          kind: task.kind,
          filePath: presetApi.filePath,
          presetApi: { preset: presetApi.preset, key: presetApi.key },
        };
      }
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
   * After the deploy completes the push reads the site's environment once
   * and names every required declaration without a configured value of the
   * declared kind. A read that fails (for example a deployToken without
   * `home.environment.list`) answers the empty list: a warning must never
   * fail a push that succeeded.
   */
  private async readUnconfiguredRequired(
    siteId: string,
    tasks: readonly { readonly environment?: readonly CloudApiEnvironmentDeclaration[] }[],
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
