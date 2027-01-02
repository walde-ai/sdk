import path from 'path';

import {
  PUBLIC_CLOUD_API_AUTH_RULE,
  type CloudApiAuthRule,
} from '@/sdk/domain/entities/cloud-api-auth-rule';
import { DEFAULT_OAUTH_CALLBACK_PATH } from '@/sdk/domain/entities/identity-provider';
import { resolveDefaultUserPool } from '@/sdk/domain/entities/user-pool-definition-reader';
import { DEDICATED_RUNTIME_DEFAULTS } from '@/sdk/domain/entities/dedicated-runtime-rule';
import type { CloudApiEnvironmentDeclaration } from '@/sdk/domain/entities/environment';
import type { WaldeIdentityProviderSpec } from '@/sdk/domain/entities/identity-provider';
import type {
  CloudApiPermission,
  CloudChartDescriptor,
  CloudConnectorDescriptor,
  CloudDescriptor,
  CloudFeedDescriptor,
  CloudFilesDescriptor,
  CloudLedgerDescriptor,
  CloudDescriptorRunInput,
  CloudDescriptorRunOutput,
  CloudTaskDescriptor,
  CloudToolDescriptor,
  CloudSkillDescriptor,
  CloudUserPoolDescriptor,
  CloudWorkflowUpgrade,
  ICloudDescriptorRunner,
  RawCloudTaskDescriptor,
  UnreadCloudDirectory,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { assertCloudApiPaths } from '@/sdk/domain/entities/cloud-api-custom-path';
import { cloudSourcePathOf } from '@/sdk/domain/entities/cloud-source-path';
import { assertConnectors } from './assert-connectors';
import { checkBoundValueSources, warnAboutBoundValueChats } from './check-bound-value-sources';
import { plainTaskWithoutTrigger } from '@/sdk/domain/entities/plain-task-without-trigger';
import type { CompiledWorkflow } from '@/sdk/domain/entities/workflow/compiled-workflow';
import { findSharedCommand } from '@/sdk/domain/entities/workflow/shared-command';
import { taskNamesOfSteps } from '@/sdk/domain/entities/workflow/task-names-of-steps';
import { MAX_WORKFLOWS_PER_SITE } from '@/sdk/domain/entities/workflow/workflow-limits';
import { refuseVersionsWithoutWorkflow } from '@/sdk/domain/entities/workflow/workflow-versions-file';
import { CompileWorkflow } from './compile-workflow';
import { checkSkillFolders } from './read-skills-module';
import { refusedTaskNameReason } from '@/sdk/domain/entities/agent-task-name';
import { FEED_GATE_TASK_NAME } from '@/sdk/domain/entities/feed-gate';
import { feedFilePath } from '@/sdk/domain/entities/feed-definition-reader';
import { validateCloudPermissions } from './validate-cloud-permissions';
import { workflowUpgradesOf } from './workflow-upgrade-tasks';

/** The trigger an `api` task declares exactly one of, and a plain task none of. */
const HTTP_API_TRIGGER_KIND = 'http-api';

/** The project's own SDK reads the task, and one that predates runtimes sends none. */
function withRuntime(task: RawCloudTaskDescriptor): CloudTaskDescriptor {
  return { ...task, runtime: task.runtime ?? { kind: 'dedicated', ...DEDICATED_RUNTIME_DEFAULTS } };
}

/**
 * The runtime in a task's bundle is that of the project's own SDK. One that
 * predates steps reports no contract, and every run of the workflow would
 * fail at such a task.
 */
function assertTasksRunAsSteps(workflow: CompiledWorkflow, tasks: readonly RawCloudTaskDescriptor[]): void {
  const task = workflow.steps.map((step) => tasks.find(({ name }) => step.kind === 'task' && name === step.task.name)).find((candidate) => candidate !== undefined && candidate.stepContract === undefined);
  if (task !== undefined) {
    throw new WaldeConfigurationError(
      `The cloud code cannot be pushed. The workflow "${workflow.name}" runs the task "${task.name}" as a step, and the @walde.ai/sdk installed in dev/cloud is too old for that. Update @walde.ai/sdk in the project and push it again.`,
      { workflow: workflow.name, task: task.name },
    );
  }
}

function unreadDirectoryWarning(directory: UnreadCloudDirectory): string {
  const declared = directory === 'cases' ? 'case categories' : directory === 'steps' ? 'agent steps' : directory === 'templates' ? 'WhatsApp templates' : directory;
  return `dev/cloud/src/${directory} was not read: the @walde.ai/sdk installed in dev/cloud does not support ${declared}. If this folder declares ${declared}, update the package and push again.`;
}

const ENVIRONMENT_KINDS: readonly string[] = Object.freeze(['variable', 'secret']);

function byName(left: { name: string }, right: { name: string }): number {
  if (left.name === right.name) {
    return 0;
  }
  return left.name < right.name ? -1 : 1;
}

function comparePermissions(
  left: { readonly kind: string; readonly name: string },
  right: { readonly kind: string; readonly name: string },
): number {
  if (left.kind !== right.kind) {
    return left.kind < right.kind ? -1 : 1;
  }
  if (left.name !== right.name) {
    return left.name < right.name ? -1 : 1;
  }
  return 0;
}

function freezePermissions(permissions: readonly CloudApiPermission[]): readonly CloudApiPermission[] {
  return Object.freeze(
    [...permissions]
      .sort(comparePermissions)
      .map((entry) => Object.freeze({
        kind: entry.kind,
        name: entry.name,
        capabilities: Object.freeze([...entry.capabilities]),
      })),
  );
}

function freezeAuth(rule: CloudApiAuthRule): CloudApiAuthRule {
  return Object.freeze({
    mode: rule.mode,
    branches: Object.freeze(
      rule.branches.map((branch) =>
        Object.freeze({
          pool: branch.pool,
          rule: branch.rule,
          values: Object.freeze([...branch.values]),
        }),
      ),
    ),
  });
}

/**
 * The environment entries a user pool needs: each identity provider's client
 * id variable and client secret secret, both required.
 */
export function userPoolEnvironmentDeclarations(
  pool: { readonly identityProviders?: readonly WaldeIdentityProviderSpec[] },
): readonly CloudApiEnvironmentDeclaration[] {
  const declarations: CloudApiEnvironmentDeclaration[] = [];
  for (const provider of pool.identityProviders ?? []) {
    declarations.push({ name: provider.clientIdVariable, kind: 'variable', required: true });
    declarations.push({ name: provider.clientSecretSecret, kind: 'secret', required: true });
  }
  return declarations;
}

function environmentKindConflict(
  pool: { readonly kind: string; readonly file: string },
  task: { readonly kind: string; readonly file: string },
  name: string,
): WaldeConfigurationError {
  return new WaldeConfigurationError(
    `The user pool file "${pool.file}" declares the environment name "${name}" as a ${pool.kind} for its identity provider, and the task file "${task.file}" declares it as a ${task.kind}; a name has one kind.`,
    { files: [pool.file, task.file], name },
  );
}

/**
 * `ReadCloudDescriptor` builds the descriptor of one push: it evaluates the
 * project's modules through the runner, refuses what breaks a rule of the
 * authoring surface with a message naming the file, resolves the project's
 * default user pool, and checks what only the whole descriptor can show:
 * that every module loaded, that no two files name one task, that every
 * workflow compiles, that every task is deployable, that every grant names a store or pool the project
 * defines with capabilities it allows, and that two tasks declaring one
 * environment name agree on its kind. Every list comes back sorted by name.
 *
 * The project's installed SDK describes the modules, and it can be older than
 * the push. What it does not send gets its default here, so every later step
 * reads a complete descriptor.
 */
export class ReadCloudDescriptor {
  private readonly compileWorkflow = new CompileWorkflow();

  constructor(private readonly runner: ICloudDescriptorRunner) {}

  async execute(input: CloudDescriptorRunInput): Promise<CloudDescriptor> {
    this.assertUniqueInputTaskFiles(input);
    this.assertWorkflowCount(input.workflowFilePaths ?? []);
    const output = await this.runner.run(input);
    const unreadDirectories = output.unreadDirectories ?? [];
    // Skills an SDK cannot read are no skills: their folders follow no rule.
    const skillWarnings = unreadDirectories.includes('skills')
      ? []
      : checkSkillFolders(input.skillFilePaths ?? [], input.skillFolders ?? []);
    // The same holds for the versions file of a workflow.
    if (!unreadDirectories.includes('workflows')) {
      this.assertVersionsHaveWorkflows(input);
    }

    if (output.failures.length > 0) {
      const [first] = output.failures;
      throw new WaldeConfigurationError(
        `The cloud code cannot be pushed. ${first.message}`,
        { failures: output.failures },
      );
    }

    this.assertUniqueTaskNames(output);
    this.assertNoReservedTaskName(output);
    const { workflows, workflowUpgrades, workflowWarnings } = this.compileWorkflows(output);
    this.assertDeployable(output, taskNamesOfSteps(workflows));
    checkBoundValueSources({ steps: output.agentSteps ?? [], workflows });
    this.assertApiPaths(output);

    const rawPools = output.userPools;
    const defaultPoolName = resolveDefaultUserPool(
      rawPools.map((pool) => ({
        name: pool.name,
        declaredDefault: pool.declaredDefault,
        filePath: output.userPoolFiles[pool.name] ?? `${pool.name}.ts`,
      })),
    );

    const rawCharts = output.charts ?? [];
    this.assertUniqueChartNames(rawCharts);
    const rawLedgers = output.ledgers ?? [];
    this.assertLedgers(rawLedgers, rawCharts);
    const rawFiles = output.files ?? [];
    this.assertUniqueFileStoreNames(rawFiles);
    const rawTools = output.tools ?? [];
    const rawFeeds = output.feeds ?? [];
    this.assertUniqueFeedNames(rawFeeds);
    validateCloudPermissions(
      output.stores,
      [
        ...output.tasks.map((task) => ({
          name: task.name,
          file: this.fileOf(output, task),
          permissions: task.permissions,
        })),
        ...rawTools.map((tool) => ({
          name: tool.fileName,
          file: cloudSourcePathOf(tool.filePath),
          permissions: tool.permissions,
        })),
        ...rawFeeds.map((feed) => ({
          name: feed.name,
          file: feedFilePath(feed.name),
          permissions: feed.permissions,
        })),
      ],
      rawPools,
      rawCharts,
      rawLedgers,
      rawFiles,
      rawFeeds,
    );
    const rawConnectors = output.connectors ?? [];
    assertConnectors({
      connectors: rawConnectors,
      tasks: output.tasks.map(withRuntime),
      userPools: rawPools.map((pool) => ({ name: pool.name, environment: userPoolEnvironmentDeclarations(pool) })),
      skillNames: (output.skills ?? []).map((skill) => skill.name),
    });
    this.assertEnvironmentKinds(output);

    const stores = Object.freeze([...output.stores].sort(byName).map((store) => Object.freeze({
      ...store,
      sortKey: store.sortKey ?? '',
      indexes: store.indexes ?? Object.freeze([]),
    })));
    const charts: readonly CloudChartDescriptor[] = Object.freeze([...rawCharts].sort(byName).map((chart) => Object.freeze({
      name: chart.name,
      terminationProtection: chart.terminationProtection,
      properties: Object.freeze({ ...chart.properties }),
    })));
    const ledgers: readonly CloudLedgerDescriptor[] = Object.freeze([...rawLedgers].sort(byName).map((ledger) => Object.freeze({
      name: ledger.name,
      chart: ledger.chart,
      terminationProtection: ledger.terminationProtection,
    })));
    const files: readonly CloudFilesDescriptor[] = Object.freeze([...rawFiles].sort(byName).map((store) => Object.freeze({
      name: store.name,
      access: store.access,
      accept: Object.freeze([...store.accept]),
      maxSizeBytes: store.maxSizeBytes,
      terminationProtection: store.terminationProtection,
    })));
    const tools: readonly CloudToolDescriptor[] = Object.freeze(
      [...rawTools]
        .sort((left, right) => byName({ name: left.fileName }, { name: right.fileName }))
        .map((tool) => Object.freeze({ ...tool })),
    );
    const skills: readonly CloudSkillDescriptor[] = Object.freeze(
      [...(output.skills ?? [])].sort(byName).map((skill) => Object.freeze({ ...skill })),
    );
    const connectors: readonly CloudConnectorDescriptor[] = Object.freeze(
      [...rawConnectors].sort(byName).map((connector) => Object.freeze({ ...connector })),
    );
    const agents = Object.freeze([...(output.agents ?? [])].sort(byName).map((agent) => Object.freeze({ ...agent })));
    const agentProfiles = Object.freeze([...(output.agentProfiles ?? [])].sort(byName).map((profile) => Object.freeze({ ...profile })));
    const agentSteps = Object.freeze([...(output.agentSteps ?? [])].sort(byName).map((step) => Object.freeze({ ...step })));
    const feeds: readonly CloudFeedDescriptor[] = Object.freeze([...rawFeeds].sort(byName).map((feed) => Object.freeze({
      name: feed.name,
      auth: freezeAuth(feed.auth),
      parameters: feed.parameters,
      check: feed.check,
      permissions: freezePermissions(feed.permissions),
    })));
    const userPools: readonly CloudUserPoolDescriptor[] = Object.freeze(
      [...rawPools]
        .sort(byName)
        .map((pool) =>
          Object.freeze({
            name: pool.name,
            default: defaultPoolName !== null && pool.name === defaultPoolName,
            selfSignUp: pool.selfSignUp,
            groups: Object.freeze([...pool.groups].sort(byName).map((group) => Object.freeze({ ...group }))),
            attributes: Object.freeze(
              [...pool.attributes].sort(byName).map((attribute) => Object.freeze({ ...attribute })),
            ),
            passwordPolicy: Object.freeze({ ...pool.passwordPolicy }),
            mfa: pool.mfa,
            terminationProtection: pool.terminationProtection,
            identityProviders: Object.freeze(
              (pool.identityProviders ?? []).map((provider) => Object.freeze({ ...provider })),
            ),
            oauthCallbackPath: pool.oauthCallbackPath ?? DEFAULT_OAUTH_CALLBACK_PATH,
          }),
        ),
    );
    const tasks: readonly CloudTaskDescriptor[] = Object.freeze(
      [...output.tasks]
        .sort(byName)
        .map((task) => Object.freeze({
          ...task,
          triggers: Object.freeze(task.triggers.map((trigger) => Object.freeze({ ...trigger }))),
          permissions: freezePermissions(task.permissions),
          auth: freezeAuth(task.auth ?? PUBLIC_CLOUD_API_AUTH_RULE),
          environment: Object.freeze((task.environment ?? []).map((declaration) => Object.freeze({ ...declaration }))),
          runtime: Object.freeze({ ...withRuntime(task).runtime }),
        })),
    );
    // An SDK that sends no runtime also logs no read of an undeclared entry: the two came together.
    const tasksWithoutUndeclaredReadLog = Object.freeze(output.tasks.filter((task) => task.runtime === undefined).map((task) => task.name).sort());
    const warnings = Object.freeze([
      ...unreadDirectories.map(unreadDirectoryWarning),
      ...skillWarnings,
      ...stores
        .filter((store): boolean => !store.exportComplete)
        .map(
          (store): string =>
            `Store '${store.name}': part of schema ${store.schema.currentVersion} cannot be checked by the platform. Edits from the hub, the CLI and the admin SDK skip those rules; your handlers still enforce them.`,
        ),
      ...charts
        .filter((chart): boolean => !chart.properties.complete)
        .map(
          (chart): string =>
            `Chart '${chart.name}': part of properties version ${chart.properties.version} cannot be checked by the platform. Edits from the CLI and the admin SDK skip those rules; your handlers still enforce them.`,
        ),
      ...workflowWarnings,
      ...warnAboutBoundValueChats({ agents: output.agents ?? [], profiles: output.agentProfiles ?? [] }),
    ]);
    const presetApis = Object.freeze(
      [...(output.presetApis ?? [])].sort(byName).map((api) => Object.freeze({ ...api })),
    );
    const presetUserPools = Object.freeze(
      [...(output.presetUserPools ?? [])]
        .sort((left, right) => byName({ name: left.pool }, { name: right.pool }))
        .map((pool) => Object.freeze({ ...pool })),
    );
    return Object.freeze({ stores, charts, ledgers, files, tools, skills, connectors, agents, agentProfiles, agentSteps, feeds, workflows, workflowUpgrades, caseCategories: Object.freeze([...(output.caseCategories ?? [])]), whatsappTemplates: Object.freeze([...(output.whatsappTemplates ?? [])].sort(byName)), userPools, tasks, tasksWithoutUndeclaredReadLog, unreadDirectories, warnings, presetApis, presetUserPools });
  }

  private assertWorkflowCount(workflowFilePaths: readonly string[]): void {
    if (workflowFilePaths.length > MAX_WORKFLOWS_PER_SITE) {
      throw new WaldeConfigurationError(
        `The cloud code cannot be pushed. The project declares ${workflowFilePaths.length} workflows, exceeding the limit of ${MAX_WORKFLOWS_PER_SITE}.`,
        { workflowCount: workflowFilePaths.length },
      );
    }
  }

  private assertVersionsHaveWorkflows({ workflowFilePaths = [], workflowVersionsFilePaths = [] }: CloudDescriptorRunInput): void {
    const refusal = refuseVersionsWithoutWorkflow({ workflowFilePaths, versionsFilePaths: workflowVersionsFilePaths });
    if (refusal !== null) {
      throw new WaldeConfigurationError(`The cloud code cannot be pushed. ${refusal.message}`, refusal.details);
    }
  }

  /** Compiles the workflows in name order. The first one with a problem refuses the push, with all of its problems. */
  private compileWorkflows(output: CloudDescriptorRunOutput): {
    readonly workflows: readonly CompiledWorkflow[];
    readonly workflowUpgrades: readonly CloudWorkflowUpgrade[];
    readonly workflowWarnings: readonly string[];
  } {
    // A runner that predates the runtimes sends none.
    const taskTimeouts = new Map(output.tasks.flatMap(({ name, runtime }) => (runtime === undefined ? [] : [[name, runtime.timeoutSeconds] as const])));
    const sources = [...(output.workflows ?? [])].sort(byName);
    const compiled = sources.map((source) => {
      const result = this.compileWorkflow.execute({ source, taskTimeouts });
      if (!result.ok) {
        throw new WaldeConfigurationError(`The cloud code cannot be pushed. ${result.refusal}`, { file: source.filePath, name: source.name });
      }
      assertTasksRunAsSteps(result.workflow, output.tasks);
      return result;
    });
    const shared = findSharedCommand(compiled.map(({ workflow }) => workflow));
    if (shared !== null) {
      throw new WaldeConfigurationError(`The cloud code cannot be pushed. ${shared.problem}`, { command: shared.command, workflows: shared.workflows });
    }
    return {
      workflows: Object.freeze(compiled.map(({ workflow }) => workflow)),
      workflowUpgrades: Object.freeze(sources.flatMap(workflowUpgradesOf)),
      workflowWarnings: compiled.flatMap(({ warnings }) => warnings),
    };
  }

  /**
   * Two chart files cannot name one chart: a chart is one table named after
   * it. Files of one directory never collide, so this guards runners that
   * return descriptors directly.
   */
  private assertUniqueChartNames(charts: readonly CloudChartDescriptor[]): void {
    const seen = new Set<string>();
    for (const chart of charts) {
      if (seen.has(chart.name)) {
        throw new WaldeConfigurationError(
          `Two chart files declare the chart "${chart.name}"; a chart name is the name of its file under dev/cloud/src/charts and belongs to one file.`,
          { name: chart.name },
        );
      }
      seen.add(chart.name);
    }
  }

  /**
   * Two file store files cannot name one file store: a store is one prefix
   * of the site's files bucket named after it. Files of one directory never
   * collide, so this guards runners that return descriptors directly.
   */
  private assertUniqueFileStoreNames(files: readonly CloudFilesDescriptor[]): void {
    const seen = new Set<string>();
    for (const store of files) {
      if (seen.has(store.name)) {
        throw new WaldeConfigurationError(
          `Two file store files declare the file store "${store.name}"; a file store name is the name of its file under dev/cloud/src/files and belongs to one file.`,
          { name: store.name },
        );
      }
      seen.add(store.name);
    }
  }

  /**
   * Two feed files cannot name one feed. Files of one directory never
   * collide, so this guards runners that return descriptors directly.
   */
  private assertUniqueFeedNames(feeds: readonly CloudFeedDescriptor[]): void {
    const seen = new Set<string>();
    for (const feed of feeds) {
      if (seen.has(feed.name)) {
        throw new WaldeConfigurationError(
          `Two feed files declare the feed "${feed.name}"; a feed name is the name of its file under dev/cloud/src/feeds and belongs to one file.`,
          { name: feed.name },
        );
      }
      seen.add(feed.name);
    }
  }

  /**
   * The push builds the task that admits the listeners of the project's
   * feeds and the tasks of its agents, so no file of the project may take
   * their names, feeds and agents or not.
   */
  private assertNoReservedTaskName(output: CloudDescriptorRunOutput): void {
    const reserved = output.tasks.find((task) => task.name === FEED_GATE_TASK_NAME);
    if (reserved !== undefined) {
      const file = `dev/cloud/src/tasks/${FEED_GATE_TASK_NAME}.ts`;
      throw new WaldeConfigurationError(
        `${file}: the task name "${FEED_GATE_TASK_NAME}" is reserved to the platform.`,
        { file, name: FEED_GATE_TASK_NAME },
      );
    }
    for (const task of output.tasks) {
      const refusal = refusedTaskNameReason(task.name);
      if (refusal !== null) {
        const file = cloudSourcePathOf(this.fileOf(output, task));
        throw new WaldeConfigurationError(`${file}: ${refusal}`, { file, name: task.name });
      }
    }
  }

  /**
   * Two ledger files cannot name one ledger, and every ledger's chart must
   * be a chart of the project: its tables and its checks name the chart's
   * table, which the same push declares.
   */
  private assertLedgers(ledgers: readonly CloudLedgerDescriptor[], charts: readonly CloudChartDescriptor[]): void {
    const seen = new Set<string>();
    const chartNames = new Set(charts.map((chart): string => chart.name));
    for (const ledger of ledgers) {
      if (seen.has(ledger.name)) {
        throw new WaldeConfigurationError(
          `Two ledger files declare the ledger "${ledger.name}"; a ledger name is the name of its file under dev/cloud/src/ledgers and belongs to one file.`,
          { name: ledger.name },
        );
      }
      seen.add(ledger.name);
      if (!chartNames.has(ledger.chart)) {
        throw new WaldeConfigurationError(
          `The ledger "${ledger.name}" posts against the chart "${ledger.chart}", which the charts directory does not define. Create dev/cloud/src/charts/${ledger.chart}.ts or point the ledger's chart at a chart of the project.`,
          { ledger: ledger.name, chart: ledger.chart },
        );
      }
    }
  }

  private fileOf(output: CloudDescriptorRunOutput, task: { name: string }): string {
    const file = output.taskFiles[task.name];
    return file ?? `the file of the task "${task.name}"`;
  }

  /**
   * Two files of one push cannot name one task: each task is deployed as
   * one Lambda, named after it, and served at one route. Checked before the
   * runner evaluates user code, so both files are named in the refusal and
   * no child process is spent on a push that cannot succeed.
   */
  private assertUniqueInputTaskFiles(input: CloudDescriptorRunInput): void {
    const filesByName = new Map<string, string>();
    for (const taskFile of input.taskFilePaths) {
      const name = path.parse(taskFile.filePath).name;
      const seen = filesByName.get(name);
      if (seen === undefined) {
        filesByName.set(name, taskFile.filePath);
        continue;
      }
      throw new WaldeConfigurationError(
        `The task files "${seen}" and "${taskFile.filePath}" both declare the task "${name}"; a task name is the name of its file and belongs to one file.`,
        { files: [seen, taskFile.filePath], name },
      );
    }
  }

  /**
   * The same uniqueness check over the runner's output, in case a test or
   * another runner returns two descriptors of one name directly.
   */
  private assertUniqueTaskNames(output: CloudDescriptorRunOutput): void {
    const filesByName = new Map<string, string>();
    for (const task of output.tasks) {
      const file = this.fileOf(output, task);
      const seen = filesByName.get(task.name);
      if (seen === undefined) {
        filesByName.set(task.name, file);
        continue;
      }
      throw new WaldeConfigurationError(
        `The task files "${seen}" and "${file}" both declare the task "${task.name}"; a task name is the name of its file and belongs to one file.`,
        { files: [seen, file], name: task.name },
      );
    }
  }

  /** Two APIs cannot answer at one path, and no API can take the name of another as its path. */
  private assertApiPaths(output: CloudDescriptorRunOutput): void {
    assertCloudApiPaths(output.tasks.filter((task) => task.kind === 'api').map((task) => ({
      name: task.name,
      path: task.declaredPath ?? task.name,
      file: this.fileOf(output, task),
    })));
  }

  /**
   * What is deployable: an `api` task declares exactly one `http-api`
   * trigger, and a plain task none of the HTTP kind, since it is never
   * reached over HTTP. A plain task without a trigger must be a step of a
   * workflow; otherwise nothing would ever run it, and it is refused by name.
   * A job or a task of a container pool costs nothing while it waits for its
   * workflow, so the push only warns about one.
   * A connector's tool has none: the platform starts it. Neither has a step
   * that waits for an answer, whose own reader has refused any: a workflow
   * starts it.
   */
  private assertDeployable(output: CloudDescriptorRunOutput, stepTasks: ReadonlySet<string>): void {
    for (const task of output.tasks) {
      const file = this.fileOf(output, task);
      if (task.kind === 'connector-tool' || task.kind === 'callback' || task.kind === 'human') {
        continue;
      }
      if (task.kind === 'api') {
        const httpTriggers = task.triggers.filter((trigger) => trigger.kind === HTTP_API_TRIGGER_KIND);
        if (task.triggers.length !== 1 || httpTriggers.length !== 1) {
          throw new WaldeConfigurationError(
            `The API task file "${file}" must declare exactly one HTTP trigger, \`readonly triggers = [WaldeTrigger.httpApi()]\`; received ${task.triggers.map((trigger) => `"${trigger.kind}"`).join(', ') || 'none'}.`,
            { file, name: task.name },
          );
        }
        continue;
      }
      const httpTriggers = task.triggers.filter((trigger) => trigger.kind === HTTP_API_TRIGGER_KIND);
      const mayWait = stepTasks.has(task.name) || task.runtime?.kind === 'job' || task.runtime?.kind === 'container-pool';
      if ((task.triggers.length === 0 && !mayWait) || httpTriggers.length > 0) {
        throw plainTaskWithoutTrigger(file);
      }
    }
  }

  /**
   * Two tasks that declare the same environment name must declare the
   * same kind. The push refuses and names both files. A user pool's
   * identity provider declares its client id variable and its client secret
   * secret the same way, so a task that declares one of those names with
   * the other kind is refused too.
   */
  private assertEnvironmentKinds(output: CloudDescriptorRunOutput): void {
    const kindsByName = new Map<string, { kind: string; file: string; owner: string }>();

    for (const pool of output.userPools) {
      const file = output.userPoolFiles[pool.name] ?? `the file of the user pool "${pool.name}"`;
      for (const declaration of userPoolEnvironmentDeclarations(pool)) {
        const seen = kindsByName.get(declaration.name);
        if (seen === undefined) {
          kindsByName.set(declaration.name, { kind: declaration.kind, file, owner: 'user pool' });
          continue;
        }
        if (seen.kind !== declaration.kind) {
          throw new WaldeConfigurationError(
            `The user pool files "${seen.file}" and "${file}" declare the environment name "${declaration.name}" with different kinds (${seen.kind} and ${declaration.kind}) for their identity providers; a name has one kind.`,
            { files: [seen.file, file], name: declaration.name },
          );
        }
      }
    }

    for (const task of output.tasks as CloudTaskDescriptor[]) {
      const file = this.fileOf(output, task);
      for (const declaration of task.environment ?? []) {
        if (!ENVIRONMENT_KINDS.includes(declaration.kind)) {
          throw new WaldeConfigurationError(
            `The task file "${file}" declares the environment name "${declaration.name}" with kind "${String(declaration.kind)}"; a kind is variable or secret.`,
            { file, name: declaration.name },
          );
        }
        const seen = kindsByName.get(declaration.name);
        if (seen === undefined) {
          kindsByName.set(declaration.name, { kind: declaration.kind, file, owner: 'task' });
          continue;
        }
        if (seen.owner === 'user pool' && seen.kind !== declaration.kind) {
          throw environmentKindConflict(seen, { kind: declaration.kind, file }, declaration.name);
        }
        if (seen.kind !== declaration.kind) {
          throw new WaldeConfigurationError(
            `The task files "${seen.file}" and "${file}" declare the environment name "${declaration.name}" with different kinds (${seen.kind} and ${declaration.kind}); two tasks that share a name must declare the same kind.`,
            { files: [seen.file, file], name: declaration.name },
          );
        }
      }
    }
  }
}
