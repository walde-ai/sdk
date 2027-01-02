import os from 'os';

import { Future, Result, err, ok } from '@/std';
import type { TaskKind } from '@/sdk/domain/entities/task-context';
import { ScaffoldProjectWorkspace } from '@/sdk/domain/interactors/workspace/scaffold-project-workspace';
import { ScaffoldApi } from '@/sdk/domain/interactors/workspace/scaffold-api';
import type { ScaffoldTaskDirectory } from '@/sdk/domain/interactors/workspace/task-directories';
import type { ScaffoldTaskResult, ScaffoldTaskTrigger } from '@/sdk/domain/interactors/workspace/scaffold-task';
import { ScaffoldTask } from '@/sdk/domain/interactors/workspace/scaffold-task';
import { ScaffoldStore } from '@/sdk/domain/interactors/workspace/scaffold-store';
import { ScaffoldChart } from '@/sdk/domain/interactors/workspace/scaffold-chart';
import { ChartWorkspaceFuture, type ChartWorkspaceParams } from './chart-workspace-future';
import { ScaffoldLedger } from '@/sdk/domain/interactors/workspace/scaffold-ledger';
import { LedgerWorkspaceFuture, type LedgerWorkspaceParams } from './ledger-workspace-future';
import { ScaffoldUserPool } from '@/sdk/domain/interactors/workspace/scaffold-user-pool';
import { ScaffoldPreset } from '@/sdk/domain/interactors/workspace/scaffold-preset';
import { ReadPresetUserPools } from '@/sdk/domain/interactors/workspace/read-preset-user-pools';
import { PresetWorkspaceFuture, type PresetWorkspaceParams } from './preset-workspace-future';
import { SyncUserPoolRegistries } from '@/sdk/domain/interactors/workspace/sync-user-pool-registries';
import { ScaffoldFiles } from '@/sdk/domain/interactors/workspace/scaffold-files';
import { ScaffoldFeed } from '@/sdk/domain/interactors/workspace/scaffold-feed';
import { SyncFeedsRegistries } from '@/sdk/domain/interactors/workspace/sync-feeds-registries';
import { SyncCaseCategoriesRegistry } from '@/sdk/domain/interactors/workspace/sync-case-categories-registry';
import { SyncFilesRegistries } from '@/sdk/domain/interactors/workspace/sync-files-registries';
import { FeedWorkspaceFuture, type FeedWorkspaceParams } from './feed-workspace-future';
import { FeedsWorkspaceFuture, type FeedsWorkspaceParams } from './feeds-workspace-future';
import { CaseCategoriesWorkspaceFuture, type CaseCategoriesWorkspaceParams } from './case-categories-workspace-future';
import { FileStoresWorkspaceFuture, FilesWorkspaceFuture } from './files-workspace-future';
import type { FileStoresWorkspaceParams, FilesWorkspaceParams } from './files-workspace-future';
import { ScaffoldTool } from '@/sdk/domain/interactors/workspace/scaffold-tool';
import { ScaffoldSkill } from '@/sdk/domain/interactors/workspace/scaffold-skill';
import { ScaffoldWhatsAppTemplate } from '@/sdk/domain/interactors/workspace/scaffold-whatsapp-template';
import { CheckAgents } from '@/sdk/domain/interactors/workspace/check-agents';
import { ScaffoldAgent } from '@/sdk/domain/interactors/workspace/scaffold-agent';
import { ScaffoldAgentProfile } from '@/sdk/domain/interactors/workspace/scaffold-agent-profile';
import { AgentProfileWorkspaceFuture, type AgentProfileWorkspaceParams, AgentWorkspaceFuture, type AgentWorkspaceParams } from './agent-workspace-future';
import { AgentsWorkspaceFuture, type AgentsWorkspaceParams } from './agents-workspace-future';
import { SkillWorkspaceFuture, type SkillWorkspaceParams } from './skill-workspace-future';
import { WhatsAppTemplateWorkspaceFuture, type WhatsAppTemplateWorkspaceParams } from './whatsapp-template-workspace-future';
import { ToolWorkspaceFuture, type ToolWorkspaceParams } from './tool-workspace-future';
import { FindLegacyStoreAccess } from '@/sdk/domain/interactors/workspace/find-legacy-store-access';
import type { ICloudDescriptorRunner } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import {
  CLOUD_DESCRIPTOR_TIMEOUT_MS,
  EsbuildCloudDescriptorRunner,
} from '@/sdk/infra/adapters/esbuild-cloud-descriptor-runner';
import { BuiltUiCheckFuture, type BuiltUiCheckParams } from './built-ui-check-future';
import { CloudWorkspaceFuture, type CloudWorkspaceParams } from './cloud-workspace-future';
import { StoreWorkspaceFuture, type StoreWorkspaceParams } from './store-workspace-future';
import {
  UserPoolWorkspaceFuture,
  type UserPoolWorkspaceParams,
} from './user-pool-workspace-future';
import {
  LocalUserPoolFuture,
  type LocalUserPoolWorkspaceParams,
} from './local-user-pool-future';
import {
  UserPoolsWorkspaceFuture,
  type UserPoolsWorkspaceParams,
} from './user-pools-workspace-future';
import { LocalTriggersFuture, type LocalTriggersParams } from './local-triggers-future';
import { LocalEventsFuture, type LocalEventsParams } from './local-events-future';
import { LocalWhatsAppFuture, type LocalWhatsAppParams } from './local-whatsapp-future';
import { LocalToolsFuture, type LocalToolsParams } from './local-tools-future';
import { LocalFeedsFuture, type LocalFeedsParams } from './local-feeds-future';
import { LocalTasksFuture, type LocalTasksParams } from './local-tasks-future';
import { LOCAL_DEV_SERVER_PORT, LocalTriggerHttpClient } from '@/sdk/infra/adapters/local-trigger-http-client';
import { LocalWorkflowsHttpClient } from '@/sdk/infra/adapters/local-workflows-http-client';
import { LocalWorkflowsFuture, type LocalWorkflowsParams } from './local-workflows-future';
import { LocalEventsHttpClient } from '@/sdk/infra/adapters/local-events-http-client';
import { LocalWhatsAppHttpClient } from '@/sdk/infra/adapters/local-whatsapp-http-client';
import { LocalToolsHttpClient } from '@/sdk/infra/adapters/local-tools-http-client';
import { LocalFeedHttpClient } from '@/sdk/infra/adapters/local-feed-http-client';

export interface ScaffoldProjectParams {
  targetPath: string;
}

export interface ScaffoldApiParams {
  /** PascalCase class name, e.g. "MyApi" */
  name: string;
  /** Absolute path to the project root (contains walde.json) */
  targetPath: string;
}

export interface ScaffoldTaskFutureParams {
  /** The task's PascalCase class name, e.g. "ContactForm" */
  name: string;
  /** The kind of task: an API, or a plain task under a trigger. */
  kind: TaskKind;
  /** Absolute path to the project root (contains walde.json) */
  targetPath: string;
  /** The directory the task file is written to; the canonical tasks directory when omitted. */
  directory?: ScaffoldTaskDirectory;
  /** The trigger a plain task is scaffolded under: required for `kind: 'task'`, refused for an API. */
  trigger?: ScaffoldTaskTrigger;
}

/**
 * Future for workspace scaffolding and local workspace inspection operations.
 * Returned by MakeWaldeWorkspace().
 */
export class WaldeWorkspaceFuture extends Future<WaldeWorkspaceFuture, never> {
  private readonly scaffoldProjectWorkspace: ScaffoldProjectWorkspace;
  private readonly scaffoldApiInteractor: ScaffoldApi;
  private readonly scaffoldTaskInteractor: ScaffoldTask;
  private readonly scaffoldStoreInteractor: ScaffoldStore;
  private readonly scaffoldChartInteractor: ScaffoldChart;
  private readonly scaffoldLedgerInteractor: ScaffoldLedger;
  private readonly scaffoldUserPoolInteractor: ScaffoldUserPool;
  private readonly scaffoldPresetInteractor: ScaffoldPreset;
  private readonly readPresetUserPoolsInteractor: ReadPresetUserPools;
  private readonly syncUserPoolRegistriesInteractor: SyncUserPoolRegistries;
  private readonly scaffoldFilesInteractor: ScaffoldFiles;
  private readonly syncFilesRegistriesInteractor: SyncFilesRegistries;
  private readonly syncCaseCategoriesRegistryInteractor: SyncCaseCategoriesRegistry;
  private readonly scaffoldToolInteractor: ScaffoldTool;
  private readonly scaffoldSkillInteractor: ScaffoldSkill;
  private readonly scaffoldWhatsAppTemplateInteractor: ScaffoldWhatsAppTemplate;
  private readonly scaffoldAgentInteractor: ScaffoldAgent;
  private readonly scaffoldAgentProfileInteractor: ScaffoldAgentProfile;
  private readonly checkAgentsInteractor: CheckAgents;
  private readonly scaffoldFeedInteractor: ScaffoldFeed;
  private readonly syncFeedsRegistriesInteractor: SyncFeedsRegistries;
  private readonly findLegacyStoreAccessInteractor: FindLegacyStoreAccess;
  private readonly descriptorRunner: ICloudDescriptorRunner;

  constructor(scaffoldingRepo: IScaffoldingRepo, descriptorRunner?: ICloudDescriptorRunner) {
    super({ parent: undefined as never });
    this.scaffoldProjectWorkspace = new ScaffoldProjectWorkspace(scaffoldingRepo);
    this.scaffoldApiInteractor = new ScaffoldApi(scaffoldingRepo);
    this.scaffoldTaskInteractor = new ScaffoldTask(scaffoldingRepo);
    this.scaffoldStoreInteractor = new ScaffoldStore(scaffoldingRepo);
    this.scaffoldChartInteractor = new ScaffoldChart(scaffoldingRepo);
    this.scaffoldLedgerInteractor = new ScaffoldLedger(scaffoldingRepo);
    this.scaffoldUserPoolInteractor = new ScaffoldUserPool(scaffoldingRepo);
    this.scaffoldPresetInteractor = new ScaffoldPreset(scaffoldingRepo);
    this.descriptorRunner = descriptorRunner ?? new EsbuildCloudDescriptorRunner({
      timeoutMs: CLOUD_DESCRIPTOR_TIMEOUT_MS,
      nodeExecutablePath: process.execPath,
      temporaryRootDirectory: os.tmpdir(),
    });
    this.syncUserPoolRegistriesInteractor = new SyncUserPoolRegistries(scaffoldingRepo, this.descriptorRunner);
    this.scaffoldFilesInteractor = new ScaffoldFiles(scaffoldingRepo);
    this.syncFilesRegistriesInteractor = new SyncFilesRegistries(scaffoldingRepo, this.descriptorRunner);
    this.syncCaseCategoriesRegistryInteractor = new SyncCaseCategoriesRegistry(scaffoldingRepo);
    this.scaffoldFeedInteractor = new ScaffoldFeed(scaffoldingRepo);
    this.syncFeedsRegistriesInteractor = new SyncFeedsRegistries(scaffoldingRepo, this.descriptorRunner);
    this.readPresetUserPoolsInteractor = new ReadPresetUserPools(scaffoldingRepo, this.descriptorRunner);
    this.scaffoldToolInteractor = new ScaffoldTool(scaffoldingRepo);
    this.scaffoldSkillInteractor = new ScaffoldSkill(scaffoldingRepo);
    this.scaffoldWhatsAppTemplateInteractor = new ScaffoldWhatsAppTemplate(scaffoldingRepo);
    this.scaffoldAgentInteractor = new ScaffoldAgent(scaffoldingRepo);
    this.scaffoldAgentProfileInteractor = new ScaffoldAgentProfile(scaffoldingRepo);
    this.checkAgentsInteractor = new CheckAgents(scaffoldingRepo, this.descriptorRunner);
    this.findLegacyStoreAccessInteractor = new FindLegacyStoreAccess(scaffoldingRepo);
  }

  scaffoldProject(params: ScaffoldProjectParams): ScaffoldProjectFuture {
    return new ScaffoldProjectFuture(this.scaffoldProjectWorkspace, params);
  }

  /**
   * Checks a built UI folder before a push: it errs for a folder that
   * `uploadUiFromFolder` would refuse, and tells whether the folder looks like
   * a source folder, all of which would become public.
   */
  checkBuiltUi(params: BuiltUiCheckParams): BuiltUiCheckFuture {
    return new BuiltUiCheckFuture(params);
  }

  /**
   * The legacy chain of `walde api create`: an API task in the directory the
   * workspace already holds.
   */
  scaffoldApi(params: ScaffoldApiParams): ScaffoldApiFuture {
    return new ScaffoldApiFuture(this.scaffoldApiInteractor, params);
  }

  /**
   * A task to scaffold: `task({ name, kind, targetPath }).scaffold().resolve()`
   * writes the contracts file and the task file under `dev/cloud/src`.
   */
  task(params: ScaffoldTaskFutureParams): TaskWorkspaceFuture {
    return new TaskWorkspaceFuture(this.scaffoldTaskInteractor, params);
  }

  /**
   * A store to scaffold: `store({ name, path }).scaffold().resolve()` writes
   * the default store file under `dev/cloud/src/stores`.
   */
  store(params: StoreWorkspaceParams): StoreWorkspaceFuture {
    return new StoreWorkspaceFuture(this.scaffoldStoreInteractor, params);
  }

  /**
   * A chart of accounts to scaffold: `chart({ name, path }).scaffold().resolve()`
   * writes `dev/cloud/src/charts/<name>.ts` with the default chart.
   */
  chart(params: ChartWorkspaceParams): ChartWorkspaceFuture {
    return new ChartWorkspaceFuture(this.scaffoldChartInteractor, params);
  }

  /**
   * A ledger to scaffold: `ledger({ name, chart, path }).scaffold().resolve()`
   * writes `dev/cloud/src/ledgers/<name>.ts` naming the chart's class.
   */
  ledger(params: LedgerWorkspaceParams): LedgerWorkspaceFuture {
    return new LedgerWorkspaceFuture(this.scaffoldLedgerInteractor, params);
  }

  /**
   * A file store to scaffold: `files({ name, path, access, accept }).scaffold().resolve()`
   * writes `dev/cloud/src/files/<name>.ts` and refreshes the two file store registries.
   */
  files(params: FilesWorkspaceParams): FilesWorkspaceFuture {
    return new FilesWorkspaceFuture(this.scaffoldFilesInteractor, params);
  }

  /**
   * The project's file stores: `fileStores({ path }).sync().resolve()` evaluates
   * them and regenerates the registries `walde.files('<name>')` is typed from;
   * `.list()` evaluates them without writing.
   */
  fileStores(params: FileStoresWorkspaceParams): FileStoresWorkspaceFuture {
    return new FileStoresWorkspaceFuture(this.syncFilesRegistriesInteractor, params);
  }

  /**
   * The project's case categories: `caseCategories({ path }).sync().resolve()`
   * regenerates the registry that `this.context.case` is typed from.
   */
  caseCategories(params: CaseCategoriesWorkspaceParams): CaseCategoriesWorkspaceFuture {
    return new CaseCategoriesWorkspaceFuture(this.syncCaseCategoriesRegistryInteractor, params);
  }

  /**
   * A tool to scaffold: `tool({ name, path }).scaffold().resolve()` writes
   * `dev/cloud/src/tools/<name>.ts` with a tool an agent can call.
   */
  tool(params: ToolWorkspaceParams): ToolWorkspaceFuture {
    return new ToolWorkspaceFuture(this.scaffoldToolInteractor, params);
  }

  /**
   * A skill to scaffold: `skill({ name, path }).scaffold().resolve()` writes
   * `dev/cloud/src/skills/<name>.ts` and the `SKILL.md` in its folder.
   */
  skill(params: SkillWorkspaceParams): SkillWorkspaceFuture {
    return new SkillWorkspaceFuture(this.scaffoldSkillInteractor, params);
  }

  /**
   * A WhatsApp template to scaffold: `whatsappTemplate({ name, path }).scaffold().resolve()`
   * writes `dev/cloud/src/templates/<name>.ts`, whose text is still to be written.
   */
  whatsappTemplate(params: WhatsAppTemplateWorkspaceParams): WhatsAppTemplateWorkspaceFuture {
    return new WhatsAppTemplateWorkspaceFuture(this.scaffoldWhatsAppTemplateInteractor, params);
  }

  /**
   * An agent to scaffold: `agent({ name, path }).scaffold().resolve()` writes
   * `dev/cloud/src/agents/<name>.ts` with an agent the push accepts.
   */
  agent(params: AgentWorkspaceParams): AgentWorkspaceFuture {
    return new AgentWorkspaceFuture(this.scaffoldAgentInteractor, params);
  }

  /**
   * A profile to scaffold: `agentProfile({ name, agent, model, path }).scaffold().resolve()`
   * writes `dev/cloud/src/agents/<name>.ts`, which joins an agent with a
   * model and a container, and with a chat when one is given.
   */
  agentProfile(params: AgentProfileWorkspaceParams): AgentProfileWorkspaceFuture {
    return new AgentProfileWorkspaceFuture(this.scaffoldAgentProfileInteractor, params);
  }

  /**
   * The project's agents: `agents({ path }).check().resolve()` applies every
   * rule of the push to them, without the network, and answers what each has.
   */
  agents(params: AgentsWorkspaceParams): AgentsWorkspaceFuture {
    return new AgentsWorkspaceFuture(this.checkAgentsInteractor, params);
  }

  /**
   * A feed to scaffold: `feed({ name, path, audience, params }).scaffold().resolve()`
   * writes `dev/cloud/src/feeds/<name>.ts` and refreshes the two feed registries.
   */
  feed(params: FeedWorkspaceParams): FeedWorkspaceFuture {
    return new FeedWorkspaceFuture(this.scaffoldFeedInteractor, params);
  }

  /**
   * The project's feeds: `feeds({ path }).sync().resolve()` evaluates them
   * and regenerates the registries `walde.feed('<name>')` is typed from.
   */
  feeds(params: FeedsWorkspaceParams): FeedsWorkspaceFuture {
    return new FeedsWorkspaceFuture(this.syncFeedsRegistriesInteractor, params);
  }

  /**
   * A user pool to scaffold: `userPool({ name, path, default }).scaffold().resolve()`
   * writes the pool file and updates both type registries.
   */
  userPool(params: UserPoolWorkspaceParams): UserPoolWorkspaceFuture {
    return new UserPoolWorkspaceFuture(this.scaffoldUserPoolInteractor, params);
  }

  /**
   * A preset to scaffold: `preset({ kind, name, path }).scaffold().resolve()`
   * writes `dev/cloud/src/presets/<name>.ts` from the kind's template, and
   * `preset({ name, path }).userPools().resolve()` reads the pools it contributes.
   */
  preset(params: PresetWorkspaceParams): PresetWorkspaceFuture {
    return new PresetWorkspaceFuture(this.scaffoldPresetInteractor, params, this.readPresetUserPoolsInteractor);
  }

  /**
   * Workspace user pools evaluation and registry sync:
   * - `userPools({ path }).sync().resolve()` validates and regenerates both registries
   * - `userPools({ path }).list().resolve()` validates and returns local pools without writing
   */
  userPools(params: UserPoolsWorkspaceParams): UserPoolsWorkspaceFuture {
    return new UserPoolsWorkspaceFuture(this.syncUserPoolRegistriesInteractor, params);
  }

  /**
   * Direct administration over a local user pool under
   * `dev/cloud/.walde/user-pools/<name>/`, used by `walde user ... --local`.
   */
  localUserPool(params: LocalUserPoolWorkspaceParams): LocalUserPoolFuture {
    return new LocalUserPoolFuture(params, this.descriptorRunner, this.checkAgentsInteractor);
  }

  /**
   * Cloud workspace checks: `cloud({ path }).legacyAccess().resolve()` scans
   * `dev/cloud/src` for removed store-access syntax without evaluating user code.
   */
  cloud(params: CloudWorkspaceParams): CloudWorkspaceFuture {
    return new CloudWorkspaceFuture(this.findLegacyStoreAccessInteractor, params);
  }

  /**
   * Local triggers over the running `walde dev`:
   * `localTriggers({ port }).run({ taskName, triggerId, data }).resolve()`
   * delivers a schedule tick through the dev server's trigger route, used
   * by `walde task run`.
   */
  localTriggers(params: LocalTriggersParams): LocalTriggersFuture {
    const port = params.port ?? LOCAL_DEV_SERVER_PORT;
    return new LocalTriggersFuture(
      { port },
      new LocalTriggerHttpClient({ baseUrl: `http://127.0.0.1:${port}`, fetchImpl: fetch }),
    );
  }

  /**
   * Local events over the running `walde dev`:
   * `localEvents({ port }).emit({ name, data }).resolve()` publishes an
   * application event through the dev server's event route, which delivers
   * it to every task of the workspace that subscribes to the name, used by
   * `walde event emit`.
   */
  localEvents(params: LocalEventsParams): LocalEventsFuture {
    const port = params.port ?? LOCAL_DEV_SERVER_PORT;
    return new LocalEventsFuture(
      { port },
      new LocalEventsHttpClient({ baseUrl: `http://127.0.0.1:${port}`, fetchImpl: fetch }),
    );
  }

  /**
   * WhatsApp of the running `walde dev`:
   * `localWhatsApp({ port }).receive(message).resolve()` delivers a message of
   * a customer to the tasks that receive them, used by `walde whatsapp receive`.
   */
  localWhatsApp(params: LocalWhatsAppParams): LocalWhatsAppFuture {
    const port = params.port ?? LOCAL_DEV_SERVER_PORT;
    return new LocalWhatsAppFuture({ port }, new LocalWhatsAppHttpClient({ baseUrl: `http://127.0.0.1:${port}`, fetchImpl: fetch }));
  }

  /**
   * Local tools over the running `walde dev`:
   * `localTools({ port }).run({ toolName, data, person }).resolve()` runs one
   * tool with no agent and no model, used by `walde tool run`.
   */
  localTools(params: LocalToolsParams): LocalToolsFuture {
    const port = params.port ?? LOCAL_DEV_SERVER_PORT;
    return new LocalToolsFuture(
      { port },
      new LocalToolsHttpClient({ baseUrl: `http://127.0.0.1:${port}`, fetchImpl: fetch }),
    );
  }

  /**
   * The workflows and cases of the running `walde dev`, without a sign-in:
   * `localWorkflows({ port }).cases()` and `.case({ reference })` are the
   * chains of a deployed site over the local cases, and `.skip(...)`,
   * `.answer(...)` and `.startFromTrigger(...)` exist only locally.
   */
  localWorkflows(params: LocalWorkflowsParams): LocalWorkflowsFuture {
    const port = params.port ?? LOCAL_DEV_SERVER_PORT;
    return new LocalWorkflowsFuture(new LocalWorkflowsHttpClient({ baseUrl: `http://127.0.0.1:${port}`, port, fetchImpl: fetch }));
  }

  /**
   * The feeds of the running `walde dev`: `localFeeds({ port }).publish({ feed,
   * params, message }).resolve()` sends a message to whoever listens, and
   * `.listen({ feed, params, ... })` receives them, used by `walde feed
   * publish` and `walde feed listen`. Neither reaches a deployed site.
   */
  localFeeds(params: LocalFeedsParams): LocalFeedsFuture {
    const port = params.port ?? LOCAL_DEV_SERVER_PORT;
    return new LocalFeedsFuture(port, new LocalFeedHttpClient({ baseUrl: `http://127.0.0.1:${port}`, fetchImpl: fetch }));
  }

  /**
   * The tasks of the workspace, read the way the push reads them:
   * `localTasks({ path }).triggers().resolve()` answers the triggers every
   * task declares, so `walde event emit` can refuse a name nothing
   * subscribes to before it asks the dev server for anything.
   */
  localTasks(params: LocalTasksParams): LocalTasksFuture {
    return new LocalTasksFuture(params, this.descriptorRunner);
  }

  async resolve(): Promise<Result<WaldeWorkspaceFuture, string>> {
    return ok(this);
  }
}

/**
 * Future for scaffolding the full dev/ project workspace.
 */
export class ScaffoldProjectFuture extends Future<void, never> {
  constructor(
    private readonly interactor: ScaffoldProjectWorkspace,
    private readonly params: ScaffoldProjectParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, string>> {
    return this.interactor.execute(this.params);
  }
}

/**
 * Future for scaffolding a new API endpoint.
 */
export class ScaffoldApiFuture extends Future<ScaffoldTaskResult, string> {
  constructor(
    private readonly interactor: ScaffoldApi,
    private readonly params: ScaffoldApiParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<ScaffoldTaskResult, string>> {
    return this.interactor.execute(this.params);
  }
}

/**
 * Navigation future returned by `WaldeWorkspaceFuture.task({ name, kind, targetPath })`.
 * It holds the interactor and the parameters and exposes `scaffold()`, which
 * yields the terminal {@link ScaffoldTaskFuture}. Resolving it directly is a
 * usage error.
 */
export class TaskWorkspaceFuture extends Future<ScaffoldTaskResult, string> {
  constructor(
    private readonly interactor: ScaffoldTask,
    private readonly params: ScaffoldTaskFutureParams,
  ) {
    super({ parent: undefined as never });
  }

  scaffold(): ScaffoldTaskTerminalFuture {
    return new ScaffoldTaskTerminalFuture(this.interactor, this.params);
  }

  async resolve(): Promise<Result<ScaffoldTaskResult, string>> {
    return err('Call .task({ name, kind, targetPath }).scaffold().resolve() to scaffold a task.');
  }
}

/**
 * Terminal future for scaffolding a task: resolves to the names of the task
 * and the directory it was written to, or the error side naming the refusal.
 */
export class ScaffoldTaskTerminalFuture extends Future<ScaffoldTaskResult, string> {
  constructor(
    private readonly interactor: ScaffoldTask,
    private readonly params: ScaffoldTaskFutureParams,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<ScaffoldTaskResult, string>> {
    return await this.interactor.execute(this.params);
  }
}
