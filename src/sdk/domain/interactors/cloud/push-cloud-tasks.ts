import path from 'path';

import { Result, err, ok } from '@/std';

import { buildCloudApiAuthSummary } from '@/sdk/domain/entities/cloud-api-auth-summary';
import type { EnvironmentEntryKind } from '@/sdk/domain/entities/environment';
import { CloudDeployResult, describeSharedLambda, type CloudDeployTriggerSummaryRow } from '@/sdk/domain/entities/cloud-deploy-result';
import { describeCustomPath } from '@/sdk/domain/entities/cloud-api-custom-path';
import { describeSchedule } from '@/sdk/domain/entities/schedule';
import type { CloudLambdaNames } from '@/sdk/domain/entities/shared-lambda';
import { WaldeError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import type { IBundleBuilder } from '@/sdk/domain/ports/out/bundle-builder';
import type { CloudApiEnvironmentDeclaration } from '@/sdk/domain/entities/environment';
import type { BundleTaskInput } from '@/sdk/domain/ports/out/bundle-builder';
import type {
  CloudDescriptor,
  CloudPresetApiSource,
  CloudTaskDescriptor,
  CloudTaskSourceFile,
  CloudTaskTriggerDescriptor,
  CloudSkillFolder,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { planSharedLambdas } from '@/sdk/domain/interactors/cloud/plan-shared-lambdas';
import { FindUndeclaredEnvironmentReads } from '@/sdk/domain/interactors/cloud/find-undeclared-environment-reads';
import type { UndeclaredEnvironmentRead } from '@/sdk/domain/entities/undeclared-environment-read';
import type { IDeployBucketCredentialsProvider } from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import type { IDeployBucketUploader } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import type { ICloudApiDeployTrigger } from '@/sdk/domain/ports/out/cloud-api-deploy-trigger';
import type { SiteEnvironmentRepository } from '@/sdk/domain/ports/out/site-environment-repository';
import type { UnconfiguredRequiredEntry } from '@/sdk/domain/entities/site-environment';
import { FEED_GATE_TASK_NAME } from '@/sdk/domain/entities/feed-gate';
import { feedGateTaskOf } from '@/sdk/domain/interactors/cloud/feed-gate-task';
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
  /** The tool files of the tools directory; absent or empty when the directory is missing. */
  toolFilePaths?: readonly string[];
  /** The skill files of the skills directory; absent or empty when the directory is missing. */
  skillFilePaths?: readonly string[];
  /** The folders of the skills directory; absent or empty when there are none. */
  skillFolders?: readonly CloudSkillFolder[];
  /** The feed files of the feeds directory; absent or empty when the directory is missing. */
  feedFilePaths?: readonly string[];
  /** The preset files of the presets directory; empty, or absent, when the directory is missing. */
  presetFilePaths?: readonly string[];
  /**
   * The stores directory, existing or not. Its cloud package is where the
   * project's modules are evaluated from.
   */
  storesDirectoryPath: string;
  /**
   * Called once, before the deploy is triggered, with the required entries
   * this push declares that the site does not declare yet: none of them can
   * hold a value before the deploy declares it, so the tasks that need them
   * answer "Task misconfigured" until each is set. Not called when there are
   * none, or when the site's environment cannot be read.
   */
  onNewRequiredEntries?: (entries: readonly UnconfiguredRequiredEntry[]) => void;
  /** The project's root: the directory the reported files are named from. */
  projectRootPath: string;
  /**
   * Called once, before the deploy is triggered, with the reads of
   * configuration by a task that does not declare it. Not called when there
   * are none.
   */
  onUndeclaredReads?: (reads: readonly UndeclaredEnvironmentRead[]) => void;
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
 * push before any bundle is built — then the tasks of the `grouped` and
 * `pooled` runtimes are planned onto their shared Lambdas, one bundle is
 * built per Lambda, and one for the gate when the project has a feed, the files behind each are scanned for configuration the task reads
 * and does not declare, the bundles are uploaded with the store and user pool lists, each task's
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
    private readonly undeclaredReadsFinder: FindUndeclaredEnvironmentReads,
    /** How the platform names the Lambdas of a site. */
    private readonly lambdaNamesOf: (siteId: string) => CloudLambdaNames,
    private readonly siteEnvironmentRepo?: SiteEnvironmentRepository,
  ) {}

  async execute(input: PushCloudTasksInput): Promise<Result<CloudDeployResult, WaldeError>> {
    let contactedPlatform = false;
    try {
      const descriptor = await this.descriptorReader.execute({
        taskFilePaths: input.taskFiles,
        storeFilePaths: [...input.storeFilePaths],
        userPoolFilePaths: [...input.userPoolFilePaths],
        chartFilePaths: [...(input.chartFilePaths ?? [])],
        ledgerFilePaths: [...(input.ledgerFilePaths ?? [])],
        fileFilePaths: [...(input.fileFilePaths ?? [])],
        ...(input.toolFilePaths !== undefined && input.toolFilePaths.length > 0 ? { toolFilePaths: [...input.toolFilePaths] } : {}),
        ...(input.skillFilePaths !== undefined && input.skillFilePaths.length > 0 ? { skillFilePaths: [...input.skillFilePaths] } : {}),
        ...(input.skillFolders !== undefined && input.skillFolders.length > 0 ? { skillFolders: [...input.skillFolders] } : {}),
        feedFilePaths: [...(input.feedFilePaths ?? [])],
        ...presetFilePathsOf(input),
        storesDirectoryPath: input.storesDirectoryPath,
      });
      const sharedLambdas = planSharedLambdas({ tasks: descriptor.tasks, names: this.lambdaNamesOf(input.siteId) });
      const bundles = await this.bundleBuilder.build({
        siteId: input.siteId,
        tasks: this.bundleTasksOf(descriptor.tasks, input.taskFiles, descriptor.presetApis ?? []),
        sharedLambdas,
        userPoolFilePaths: [...input.userPoolFilePaths],
        // An older project SDK leaves the feeds directory unread: no feed, no gate.
        feedFilePaths: descriptor.feeds.length === 0 ? [] : [...(input.feedFilePaths ?? [])],
        ...presetFilePathsOf(input),
      });
      const declarers = this.environmentDeclarersOf(descriptor);
      if (input.onNewRequiredEntries !== undefined) {
        const newRequired = await this.readNewRequired(input.siteId, declarers);
        if (newRequired.length > 0) {
          input.onNewRequiredEntries(newRequired);
        }
      }
      // The gate is left out: a feed cannot declare an entry, so a finding
      // would tell the developer nothing they can act on.
      const undeclaredReads = await this.undeclaredReadsFinder.execute({
        bundles: bundles.filter((bundle) => bundle.name !== FEED_GATE_TASK_NAME),
        declarers,
        projectRootPath: input.projectRootPath,
      });
      if (undeclaredReads.length > 0) {
        input.onUndeclaredReads?.(undeclaredReads);
      }
      contactedPlatform = true;
      const credentials = await this.credentialsProvider.request(input.siteId);
      const uploaded = await this.uploader.upload({
        bundles,
        credentials,
        stores: descriptor.stores,
        charts: descriptor.charts,
        ledgers: descriptor.ledgers,
        files: descriptor.files,
        feeds: descriptor.feeds,
        userPools: descriptor.userPools,
        tasks: descriptor.feeds.length === 0 ? descriptor.tasks : [...descriptor.tasks, feedGateTaskOf(descriptor.feeds)],
        // A task whose code reads what it does not declare keeps the whole
        // site's configuration, so this push does not break it. One in a
        // shared Lambda never does: the tasks beside it would receive it too.
        // One whose SDK would not log such a read keeps it too: the scan can
        // miss a read, and nobody would learn of it.
        // The gate always does: the scan can miss a read, and a gate without
        // the value it reads would refuse every subscription.
        tasksWithSiteEnvironment: new Set([
          ...undeclaredReads.filter((read) => !read.sharedRuntime).map((read) => read.taskName),
          ...(descriptor.tasksWithoutUndeclaredReadLog ?? []),
          ...(descriptor.feeds.length === 0 ? [] : [FEED_GATE_TASK_NAME]),
        ]),
        sharedLambdas,
      });
      const triggered = await this.deployTrigger.trigger({
        siteId: input.siteId,
        manifestEtag: uploaded.manifestEtag,
      });
      const outcome = await this.deployOutcome.execute({ siteId: input.siteId, deployId: triggered.deployId });
      const outcomeWarnings = outcome.state === 'unconfirmed' ? [UNCONFIRMED_DEPLOY_WARNING] : [];
      const unconfiguredRequiredEntries = await this.readUnconfiguredRequired(input.siteId, declarers);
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
        publishedTaskVersions: outcome.publishedTaskVersions ?? [],
        keptTaskVersions: outcome.keptTaskVersions ?? [],
        containerWarnings: outcome.containerWarnings ?? [],
        created: [],
        updated: [],
        deleted: [],
        warnings: [...outcomeWarnings, ...descriptor.warnings],
        unconfiguredRequired: unconfiguredRequiredEntries.map((entry) => entry.name),
        unconfiguredRequiredEntries,
        undeclaredReads,
        authSummary,
        triggerSummary: this.triggerSummaryOf(descriptor.tasks),
        sharedLambdas: sharedLambdas.map(describeSharedLambda),
        customPaths: descriptor.tasks.flatMap((task) => (task.declaredPath === undefined
          ? []
          : [describeCustomPath({ name: task.name, path: task.declaredPath, auth: task.auth.mode })])),
      });
    } catch (error) {
      if (error instanceof WaldeError) {
        return err(error);
      }
      // Until the credentials are requested the push only reads and compiles
      // the project, so the cause names no resource and no credential of the
      // platform. A later cause can, and stays off the message.
      const cause = !contactedPlatform && error instanceof Error ? `: ${error.message}` : '';
      return err(new WaldeUnexpectedError(`Cloud code push failed${cause}`, error as Error));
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
      const httpTrigger = task.triggers.find((trigger) => trigger.kind === 'http-api');
      const route = httpTrigger?.kind === 'http-api' ? { routeName: httpTrigger.routeName } : {};
      const presetApi = presetApis.find((candidate) => candidate.name === task.name);
      if (presetApi !== undefined) {
        return {
          name: task.name,
          kind: task.kind,
          filePath: presetApi.filePath,
          presetApi: { preset: presetApi.preset, key: presetApi.key },
          ...route,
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
      return { name: task.name, kind: task.kind, filePath: file.filePath, ...route };
    });
  }

  /**
   * After the deploy completes the push reads the site's environment once
   * and names every required declaration without a configured value of the
   * declared kind, with the tasks (and `user-pool:<name>` entries) that
   * declare it. A read that fails (for example a deployToken without
   * `home.environment.list`) answers the empty list: a warning must never
   * fail a push that succeeded.
   */
  private async readUnconfiguredRequired(
    siteId: string,
    declarers: readonly EnvironmentDeclarer[],
  ): Promise<UnconfiguredRequiredEntry[]> {
    const requiredByName = requiredDeclarationsOf(declarers);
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

    return entriesOf(requiredByName, (name, kind) => configuredKinds.get(name) !== kind);
  }

  /**
   * Before the deploy the push reads the site's environment once and names
   * every required declaration the site does not declare yet: `env set`
   * refuses a name until a deploy declares it, so such an entry has no value
   * when the deploy ends. A declared entry without a value is left to the
   * warning after the deploy. A read that fails answers the empty list.
   */
  private async readNewRequired(siteId: string, declarers: readonly EnvironmentDeclarer[]): Promise<UnconfiguredRequiredEntry[]> {
    const requiredByName = requiredDeclarationsOf(declarers);
    if (requiredByName.size === 0 || this.siteEnvironmentRepo === undefined) {
      return [];
    }
    let declaredNames: Set<string>;
    try {
      const environment = await this.siteEnvironmentRepo.get(siteId);
      declaredNames = new Set(environment.entries.map((entry) => entry.name));
    } catch {
      return [];
    }
    return entriesOf(requiredByName, (name) => !declaredNames.has(name));
  }

  /** The tasks, and the `user-pool:<name>` entries of the federated pools, with the environment each declares. */
  private environmentDeclarersOf(descriptor: Pick<CloudDescriptor, 'tasks' | 'userPools'>): EnvironmentDeclarer[] {
    return [
      ...descriptor.tasks,
      ...descriptor.userPools.map((pool) => ({ name: `user-pool:${pool.name}`, environment: userPoolEnvironmentDeclarations(pool) })),
    ];
  }
}

interface EnvironmentDeclarer {
  readonly name: string;
  readonly environment?: readonly CloudApiEnvironmentDeclaration[];
}

type RequiredDeclarations = Map<string, { kind: EnvironmentEntryKind; usedBy: Set<string> }>;

/** Every required declaration by name, with its kind and the declarers that name it. */
function requiredDeclarationsOf(declarers: readonly EnvironmentDeclarer[]): RequiredDeclarations {
  const requiredByName: RequiredDeclarations = new Map();
  for (const declarer of declarers) {
    for (const declaration of declarer.environment ?? []) {
      if (declaration.required) {
        const existing = requiredByName.get(declaration.name);
        if (existing === undefined) {
          requiredByName.set(declaration.name, { kind: declaration.kind, usedBy: new Set([declarer.name]) });
        } else {
          existing.usedBy.add(declarer.name);
        }
      }
    }
  }
  return requiredByName;
}

/** The required declarations the predicate keeps, sorted by name, each with its sorted declarers. */
function entriesOf(
  requiredByName: RequiredDeclarations,
  keep: (name: string, kind: EnvironmentEntryKind) => boolean,
): UnconfiguredRequiredEntry[] {
  return [...requiredByName.entries()]
    .filter(([name, { kind }]) => keep(name, kind))
    .map(([name, { kind, usedBy }]) => Object.freeze({ name, kind, usedBy: [...usedBy].sort() }))
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
}
