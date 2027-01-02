import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import * as http from 'http';
import * as path from 'path';
import { realpathSync } from 'fs';
import * as fs from 'fs/promises';
import type { Dirent } from 'fs';
import { pathToFileURL } from 'url';

import type { AgentProfileDefinition } from '@/sdk/domain/entities/agent-definition';
import { WaldeApi } from '@/sdk/domain/entities/api';
import {
  type CloudApiAuthRule,
  PUBLIC_CLOUD_API_AUTH_RULE,
  buildPublicManifestApis,
  readApiAuth,
  readAuthRule,
  type ReadApiAuthPoolEntry,
} from '@/sdk/domain/entities/cloud-api-auth-rule';
import {
  buildCloudApiAuthSummary,
  renderAuthSummary,
} from '@/sdk/domain/entities/cloud-api-auth-summary';
import { assertCloudApiPaths, describeCustomPath, readDeclaredApiPath, renderCloudApiCustomPaths } from '@/sdk/domain/entities/cloud-api-custom-path';
import { CLOUD_API_URL_PREFIX } from '@/sdk/domain/entities/cloud-api-path';
import { CognitoSrpClient } from '@/sdk/domain/entities/auth/srp-client';
import { CognitoSrpServer } from '@/sdk/domain/entities/auth/srp-server';
import { SrpVerifierFactory } from '@/sdk/domain/entities/auth/srp-verifier-factory';
import { StoreDefinitionReader } from '@/sdk/domain/entities/store-definition-reader';
import { ChartDefinitionReader } from '@/sdk/domain/entities/chart-definition-reader';
import type { ChartDefinition } from '@/sdk/domain/entities/chart-definition';
import { LedgerDefinitionReader } from '@/sdk/domain/entities/ledger-definition-reader';
import type { LedgerDefinition } from '@/sdk/domain/entities/ledger-definition';
import type { StoreDefinition } from '@/sdk/domain/entities/store-definition';
import { FilesDefinitionReader } from '@/sdk/domain/entities/files-definition-reader';
import type { FilesDefinition } from '@/sdk/domain/entities/files-definition';
import { FeedDefinitionReader, feedFilePath } from '@/sdk/domain/entities/feed-definition-reader';
import type { FeedDefinition } from '@/sdk/domain/entities/feed-definition';
import { refusedTaskNameReason } from '@/sdk/domain/entities/agent-task-name';
import { FEED_GATE_TASK_NAME } from '@/sdk/domain/entities/feed-gate';
import { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { FEEDS_MANIFEST_PATH } from '@/sdk/domain/entities/feed-manifest';
import { makeFeedAdmission } from '@/sdk/infra/runtime/feed-gate-handler';
import { LocalFeedBroker } from '@/sdk/infra/dev/local-feed-broker';
import { LocalFeeds } from '@/sdk/infra/dev/local-feeds';
import { LOCAL_FEEDS_ROUTE_PREFIX } from '@/sdk/infra/adapters/local-feed-http-client';
import { LocalFilesEngine } from '@/sdk/infra/dev/local-files-engine';
import { LocalFilesEngineFactory } from '@/sdk/infra/dev/local-files-engine-factory';
import {
  LOCAL_FILES_ROUTE_PREFIX,
  LOCAL_UPLOAD_FIELDS,
  LocalFilesTargetSigner,
  generateLocalFilesSigningKey,
} from '@/sdk/infra/dev/local-files-target-signer';
import { multipartBoundaryOf, readMultipartForm } from '@/sdk/infra/dev/local-multipart-form';
import { PUBLIC_INLINE_CONTENT_TYPES } from '@/sdk/domain/entities/public-safe-content-types';

/** The bytes an upload's form may carry beside the file: the fields and the boundaries. */
const LOCAL_UPLOAD_FORM_OVERHEAD_BYTES = 64 * 1024;
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import {
  UserPoolDefinitionReader,
  resolveDefaultUserPool,
} from '@/sdk/domain/entities/user-pool-definition-reader';
import { declaresRawRequest, rawRequestRefusal } from '@/sdk/domain/entities/raw-request';
import { WaldeConfigurationError, WaldeValidationError } from '@/sdk/domain/errors';
import { STRIPE_EVENT_TYPES, WHATSAPP_MESSAGE_EVENT_NAME, WaldeCloudEvent, stripeEventName } from '@/sdk/domain/entities/walde-cloud-event';
import { readApiPermissions } from '@/sdk/domain/interactors/cloud/read-api-permissions';
import { validateCloudPermissions } from '@/sdk/domain/interactors/cloud/validate-cloud-permissions';
import type { RuntimeUserPoolConfig } from '@/sdk/domain/ports/out/user-pool-config-source';
import type { JsonWebKeyMaterial } from '@/sdk/domain/ports/out/user-pool-key-source';
import { SystemClock } from '@/sdk/infra/adapters/auth/system-clock';
import { WebCryptoSrpCrypto } from '@/sdk/infra/adapters/auth/web-crypto-srp-crypto';
import { LocalAuthConsole } from '@/sdk/infra/dev/auth/local-auth-console';
import { LocalAuthServer } from '@/sdk/infra/dev/auth/local-auth-server';
import { LocalAuthStateStore } from '@/sdk/infra/dev/auth/local-auth-state-store';
import { LocalSigningKeys } from '@/sdk/infra/dev/auth/local-signing-keys';
import { LocalTokenIssuer } from '@/sdk/infra/dev/auth/local-token-issuer';
import { LocalTotp } from '@/sdk/infra/dev/auth/local-totp';
import { LocalUserPoolIdentity } from '@/sdk/infra/dev/auth/local-user-pool-identity';
import type { TaskKind } from '@/sdk/domain/entities/task-context';
import { kebabToPascal } from '@/sdk/domain/entities/store-definition-reader';
import {
  listChartFiles,
  listLedgerFiles,
  listFileStoreFiles,
  listFeedFiles,
  feedsDirectoryBeside,
  filesDirectoryBeside,
  listToolFiles,
  toolsDirectoryBeside,
  agentsDirectoryBeside,
  stepsDirectoryBeside,
  skillsDirectoryBeside,
  listConnectorFiles,
  connectorsDirectoryBeside,
  listPresetFiles,
  listStoreFiles,
  listUserPoolFiles,
  presetsDirectoryBeside,
  taskSourceKindOfDirectory,
  casesDirectoryBeside,
  templatesDirectoryBeside,
  workflowsDirectoryBeside,
} from '@/sdk/infra/adapters/cloud-source-files';
import { type PresetDefinition, readPresetModule } from '@/sdk/domain/entities/preset-definition-reader';
import { LocalWaldeCloudConfigSource } from '@/sdk/infra/dev/local-notification-relay';
import { LocalFileStoreEngineFactory } from '@/sdk/infra/dev/local-file-store-engine-factory';
import { LocalFileUserPoolAdminEngineFactory } from '@/sdk/infra/dev/local-file-user-pool-admin-engine-factory';
import {
  LOCAL_USER_POOL_API_VERSION,
  LocalUserPoolStore,
  type LocalUserPoolMetadata,
} from '@/sdk/infra/dev/local-user-pool-store';
import { DotEnvFileParser } from '@/sdk/infra/dev/dot-env-file-parser';
import { LocalConfigurationSource } from '@/sdk/infra/adapters/local-configuration-source';
import { createTaskHandler } from '@/sdk/infra/lambda/walde-task-handler';
import type { RuntimeTaskInstance } from '@/sdk/infra/runtime/task-runtime';
import type { LambdaProxyResult } from '@/sdk/infra/runtime/http-api-invocation-adapter';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { plainTaskWithoutTrigger } from '@/sdk/domain/entities/plain-task-without-trigger';
import type { ProjectCaseCategories } from '@/sdk/domain/entities/case/case-categories-definition-reader';
import { misplacedWaitingStep } from '@/sdk/domain/entities/workflow/misplaced-step';
import { namedStepClassesOf } from '@/sdk/domain/interactors/cloud/read-steps-module';
import { taskNamesOfSteps } from '@/sdk/domain/entities/workflow/task-names-of-steps';
import { isWaldeCallbackStepClass } from '@/sdk/domain/entities/workflow/walde-callback-step';
import { isWaldeHumanStepClass } from '@/sdk/domain/entities/workflow/walde-human-step';
import type { NamedTaskClass } from '@/sdk/domain/entities/workflow/workflow-definition-reader';
import { SCHEDULE_BRAND, TRIGGER_BRAND, type WaldeScheduleValue } from '@/sdk/domain/entities/task-trigger';
import { EVENT_BRAND, isSubscribableEventName, reservedOpPrefixOf } from '@/sdk/domain/entities/walde-event';
import { EVENT_NAME_MAX_LENGTH, EVENT_NAME_PATTERN } from '@/sdk/domain/entities/walde-event';
import { describeSchedule } from '@/sdk/domain/entities/schedule';
import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';
import { triggerOutcomeDocumentOf, type LocalEventDispatchDocument, type TriggerRunDocument } from '@/sdk/domain/entities/trigger-run';
import type { WaldeScheduleSpec } from '@/sdk/domain/entities/schedule-spec';
import { validateScheduleSpec } from '@/sdk/domain/entities/schedule-spec';
import { TRIGGER_ID_PATTERN } from '@/sdk/domain/entities/queued-trigger-reader';
import { LocalContainerPools, type LocalPoolTask } from '@/sdk/infra/dev/local-container-pools';
import { BundleBuilder, MAX_BUNDLE_ENTRY_POINTS_PER_BUILD } from '@/sdk/infra/adapters/bundle-builder';
import { planSharedLambdas } from '@/sdk/domain/interactors/cloud/plan-shared-lambdas';
import { readApiEnvironmentDeclarations, type EnvironmentDeclarer } from '@/sdk/domain/entities/environment';
import type { WaldePermissionEntry } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { CloudTaskRuntimeDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { cloudLambdaNamesOf } from '@/sdk/infra/adapters/task-lambda-name';
import { LOCAL_SITE_ID } from '@/sdk/infra/dev/local-notification-relay';
import { readTaskRuntime } from '@/sdk/domain/interactors/cloud/read-task-runtime';
import type { IInvocationAdapter } from '@/sdk/domain/ports/in/invocation-adapter';
import { InvocationAdapterRegistry } from '@/sdk/domain/entities/invocation-adapter-registry';
import { DefaultInvocationAdapterRegistryFactory, type DefaultTriggerSource } from '@/sdk/infra/runtime/default-invocation-adapter-registry';
import { LocalFileDeadLetterForwarder } from '@/sdk/infra/dev/local-file-dead-letter-forwarder';
import { buildLocalEventDeliveryRecord, buildLocalApplicationEventEnvelope, buildLocalScheduleTickRecord } from '@/sdk/infra/dev/local-trigger-record';
import { LOCAL_TRIGGERS_ROUTE_PREFIX } from '@/sdk/infra/adapters/local-trigger-http-client';
import { LOCAL_EVENTS_ROUTE_PREFIX } from '@/sdk/infra/adapters/local-events-http-client';
import { LOCAL_TOOLS_ROUTE_PREFIX } from '@/sdk/infra/adapters/local-tools-http-client';
import { ReadToolsModule } from '@/sdk/domain/interactors/cloud/read-tools-module';
import type { ToolDefinition } from '@/sdk/domain/entities/tool-definition';
import { ToolDefinitionReader } from '@/sdk/domain/entities/tool-definition-reader';
import { cloudSourcePathOf } from '@/sdk/domain/entities/cloud-source-path';
import { importCloudModule } from '@/sdk/infra/dev/import-cloud-module';
import { isLocalDevCaller } from '@/sdk/infra/dev/is-local-dev-caller';
import { type LocalSteps, checkLocalAgents } from '@/sdk/infra/dev/check-local-agents';
import { LocalSkills } from '@/sdk/infra/dev/local-skills';
import { LocalToolRunner } from '@/sdk/infra/dev/local-tool-runner';
import { LocalEventDispatcher } from '@/sdk/infra/dev/local-event-dispatcher';
import type { LocalEventSubscriber } from '@/sdk/infra/dev/local-event-dispatcher';
import { OutcomeRecordingAdapter } from '@/sdk/infra/dev/outcome-recording-adapter';
import { localTaskHost, withTaskTimeout } from '@/sdk/infra/dev/run-with-task-timeout';
import { LocalCaseCategories } from '@/sdk/infra/dev/local-case-categories';
import { LocalWhatsAppTemplates } from '@/sdk/infra/dev/local-whatsapp-templates';
import { LocalEngineLoader } from '@/sdk/infra/dev/workflows/local-engine-loader';
import type { LocalStepTask } from '@/sdk/infra/dev/workflows/local-step-runner';
import { localTaskSite } from '@/sdk/infra/dev/local-task-site';
import { LocalStripe } from '@/sdk/infra/dev/stripe/local-stripe';
import { readLocalStripeKeys } from '@/sdk/infra/dev/stripe/local-stripe-keys';
import { STRIPE_ADDRESS } from '@/sdk/infra/dev/stripe/stripe-test-api';
import { LocalLinkPage } from '@/sdk/infra/dev/local-link-page';
import { businessNameOfPool, LOCAL_LINK_ROUTE_PREFIX, LocalSiteUserAccountsFactory } from '@/sdk/infra/dev/local-site-user-accounts';
import { LocalRunUsage } from '@/sdk/infra/dev/local-run-usage';
import { LocalStaffNotifications } from '@/sdk/infra/dev/local-staff-notifications';
import { LocalWhatsApp } from '@/sdk/infra/dev/local-whatsapp';
import { LOCAL_WHATSAPP_ROUTE } from '@/sdk/infra/adapters/local-whatsapp-http-client';
import type { LocalWhatsAppMessage } from '@/sdk/domain/ports/out/local-whatsapp-client';
import { LocalTaskCaseRepositoryFactory } from '@/sdk/infra/dev/workflows/local-task-case-repository-factory';
import type { LocalWorkflowRoutes } from '@/sdk/infra/dev/workflows/local-workflow-routes';
import { LocalWorkflowRuntime } from '@/sdk/infra/dev/workflows/local-workflow-runtime';
import { LocalWorkflows } from '@/sdk/infra/dev/local-workflows';
import { describeTriggerOutcome } from '@/sdk/infra/dev/trigger-outcome-description';
import {
  getDefaultWaldeAuthSources,
  setDefaultWaldeAuthSources,
  setDefaultWaldeCloudConfigSource,
  setDefaultWaldeConfigurationSource,
  setDefaultWaldeFeedPublisherFactory,
  setDefaultWaldeFilesEngineFactory,
  setDefaultWaldeFilesTargetSigner,
  setDefaultWaldeStoreEngineFactory,
  setDefaultWaldeTaskCaseRepositoryFactory,
  setDefaultWaldeTaskSiteFactory,
  setDefaultWaldeStripeGatewayFactory,
  setDefaultSiteUserAccountsFactory,
  setDefaultRunUsageGatewayFactory,
  setDefaultStaffNotificationGatewayFactory,
  setDefaultWaldeWhatsAppGatewayFactory,
  setDefaultWaldeUserPoolAdminEngineFactory,
  setLocalEventDispatcher,
} from '@/sdk/make-walde-cloud';

const USER_POOLS_MANIFEST_PATH = '/_walde/manifests/user-pools.json';

/** A tool of the workspace and the file it was read from. */
interface LoadedLocalTool {
  readonly definition: ToolDefinition;
  readonly filePath: string;
}

/** What publishes an event the event route delivers: the terminal, through `walde event emit`. */
const CLI_EVENT_SOURCE = 'cli';

/** What an event of the platform names as its publisher, as on a deployed site. */
const PLATFORM_EVENT_SOURCE = 'walde';

interface WaldeDevServerResponse {
  payload: unknown;
  metadata: Record<string, unknown>;
}

interface LoadedLocalUserPool {
  readonly definition: UserPoolDefinition;
  readonly metadata: LocalUserPoolMetadata;
  readonly identity: LocalUserPoolIdentity;
  readonly store: LocalUserPoolStore;
  readonly isDefault: boolean;
}

type TaskConstructor = new () => RuntimeTaskInstance;

/** A task file the server mounts a route for: it instantiates the class per request, as the Lambda cold-starts per invocation. */
interface ServedTask {
  readonly taskConstructor: TaskConstructor;
  readonly taskName: string;
  readonly defaultTaskKind: TaskKind;
  readonly filePath: string;
  /** What follows `/_walde/api/` in its URL: the path its class declares, or the task's name. */
  readonly path: string;
  /** Whether the class declares its path. */
  readonly hasCustomPath: boolean;
  /** The timeout of the task's runtime, which bounds each request. */
  readonly timeoutSeconds: number;
}

/** One trigger of a local task the dev server can deliver by hand. */
interface LocalTrigger {
  readonly id: string;
  readonly kind: 'schedule' | 'event';
  /** The trigger as a sentence: `WaldeSchedule.describe()` for a schedule, the event name for an event. */
  readonly description: string;
  /** The schedule of a schedule trigger. */
  readonly schedule?: WaldeScheduleValue;
  /** The event name an event trigger subscribes to. */
  readonly eventName?: string;
}

/**
 * A plain task of the task directories: it has no route, and is
 * instantiated only when one of its triggers is run through
 * `walde task run`, as a schedule never fires on a timer locally.
 */
interface LocalTriggerTask {
  readonly taskConstructor: TaskConstructor;
  readonly taskName: string;
  readonly filePath: string;
  readonly triggers: readonly LocalTrigger[];
  /** The timeout of the task's runtime, which bounds each delivery. */
  readonly timeoutSeconds: number;
}

/** The outcome document of a trigger run as the route refuses it: the message, and the code of what was not declared. */
interface TriggerRouteRefusal {
  readonly error: string;
  readonly code: 'unknown-task' | 'unknown-trigger' | 'invalid-body' | 'event-needs-data';
}

/** The refusal of the event route: the message, and the code of what was wrong. */
interface EventRouteRefusal {
  readonly error: string;
  readonly code: 'unknown-event' | 'invalid-body';
}

/** What the dev server answers to one delivery: the document, or a refusal with its status. */
type TriggerRouteAnswer =
  | { readonly kind: 'run'; readonly document: TriggerRunDocument }
  | { readonly kind: 'refused'; readonly status: 404 | 400; readonly refusal: TriggerRouteRefusal };

/** What the event route answers: the deliveries of the publication, or a refusal with its status. */
type EventRouteAnswer =
  | { readonly kind: 'delivered'; readonly document: LocalEventDispatchDocument }
  | { readonly kind: 'refused'; readonly status: 404 | 400; readonly refusal: EventRouteRefusal };

/** The outcome of a run as the server's own log line states it. */
function describeOutcome(document: TriggerRunDocument): string {
  return describeTriggerOutcome(document.outcome, document.deadLetter);
}

/** How a `Local trigger:` line says a trigger is delivered by hand: a schedule runs, an event is emitted. */
function triggerDeliveryHint(localTask: { readonly taskName: string }, trigger: LocalTrigger): string {
  if (trigger.eventName === WHATSAPP_MESSAGE_EVENT_NAME) {
    return 'receive: walde whatsapp receive "Hello" --from +393335550123';
  }
  if (trigger.kind === 'event') {
    return `emit: walde event emit ${trigger.eventName} --data '{…}'`;
  }
  return `run: walde task run ${localTask.taskName} --trigger ${trigger.id}`;
}

/** An event trigger, with the name it subscribes to; every event trigger the dev server keeps names one. */
type LocalEventTrigger = LocalTrigger & { readonly kind: 'event'; readonly eventName: string };

function isEventTrigger(trigger: LocalTrigger): trigger is LocalEventTrigger {
  return trigger.kind === 'event' && typeof trigger.eventName === 'string';
}

/** Whether a value is a plain JSON object: an array, `null` and every other value are not. */
function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface WaldeDevServerTasksParams {
  /**
   * The directories holding the task files, each read by its name: the
   * canonical tasks directory, the legacy `apis` directory, or both. A
   * missing directory holds none.
   */
  tasksDirectories: readonly string[];
  /** The directory holding the store files, one file per store; a missing directory means no stores. */
  storesDirectory: string;
  /** The directory every store's local data lives under, one sub-directory per store. */
  localStoreRoot: string;
  /** The directory holding the user pool files, one file per pool; a missing directory means no user pools. */
  userPoolsDirectory: string;
  /** The directory every user pool's local data lives under, one sub-directory per pool. */
  localUserPoolRoot: string;
  /**
   * The directory holding the preset files, one file per preset; `presets`
   * beside the user pools directory when omitted, and a missing directory
   * means no presets.
   */
  presetsDirectory?: string;
  /** The git-ignored local configuration file (dev/cloud/.env.local). */
  environmentFile: string;
  port: number;
  /** The file of the workflow engine, for a test of a build that does not have it. The one of this package when omitted. */
  localEngineFile?: string;
  /** Where a test answers in the place of Stripe. Stripe's own address when omitted. */
  stripeAddress?: string;
}

/** The parameters the server took while every task was a Cloud API: one APIs directory. */
export interface WaldeDevServerLegacyParams {
  /** The directory holding the Cloud API handlers, one file per route. */
  apisDirectory: string;
  /** The directory holding the store files, one file per store; a missing directory means no stores. */
  storesDirectory: string;
  /** The directory every store's local data lives under, one sub-directory per store. */
  localStoreRoot: string;
  /** The directory holding the user pool files, one file per pool; a missing directory means no user pools. */
  userPoolsDirectory: string;
  /** The directory every user pool's local data lives under, one sub-directory per pool. */
  localUserPoolRoot: string;
  /** The git-ignored local configuration file (dev/cloud/.env.local). */
  environmentFile: string;
  port: number;
}

export type WaldeDevServerParams = WaldeDevServerTasksParams | WaldeDevServerLegacyParams;

function isLegacyParams(params: WaldeDevServerParams): params is WaldeDevServerLegacyParams {
  return 'apisDirectory' in params;
}

/**
 * The real path of a path that may not exist yet, as the local store
 * directories do not before the first write: the nearest existing ancestor
 * is resolved and the missing segments are appended to it.
 */
function realPathThroughMissing(targetPath: string): string {
  let current = path.resolve(targetPath);
  const missing: string[] = [];
  while (true) {
    try {
      return path.join(realpathSync.native(current), ...missing);
    } catch {
      const parent = path.dirname(current);
      if (parent === current) {
        return targetPath;
      }
      missing.unshift(path.basename(current));
      current = parent;
    }
  }
}

/**
 * The local server behind `walde dev`. It mounts every API task of the task
 * directories at `/_walde/api/<path>`, the path an API declares or its name, and delegates each request to the
 * same task runtime a deployed Lambda runs, so the request contract — raw
 * body, schema validation, response envelope and headers — has exactly one
 * implementation.
 */
export class WaldeDevServer {
  private readonly tasksDirectories: readonly string[];
  /** The APIs by name. */
  private readonly servedTasks: Map<string, ServedTask>;
  /** The same APIs by effective path, which a request must match whole. */
  private readonly servedTasksByPath = new Map<string, ServedTask>();
  private readonly localTriggerTasks: Map<string, LocalTriggerTask>;
  /** The classes of the task files, which the steps of the workflows name. */
  private readonly projectTasks: NamedTaskClass[] = [];
  private readonly workflows: LocalWorkflowRuntime;
  private workflowRoutes: LocalWorkflowRoutes | null = null;
  private eventDispatcher: LocalEventDispatcher | null = null;
  /** The file of every plain task that declares no trigger, by task name. */
  private readonly filesWithoutTrigger = new Map<string, string>();
  private readonly runtimesByTaskName = new Map<string, CloudTaskRuntimeDescriptor>();
  private readonly poolTasks: LocalPoolTask[] = [];
  private readonly routeAuthRules: Map<string, CloudApiAuthRule>;
  private localUserPools: readonly LoadedLocalUserPool[] = [];
  /** Read last, so a request has them and a module that loads has not. */
  private agentProfiles: readonly AgentProfileDefinition[] = [];
  private presets: readonly PresetDefinition[] = [];
  private localAuthServer: LocalAuthServer | null = null;
  private fileStores: ReadonlyMap<string, FilesDefinition> = new Map();
  private tools: readonly LoadedLocalTool[] = [];
  private localToolRunner: LocalToolRunner = new LocalToolRunner([]);
  private localSkills: LocalSkills | null = null;
  private localFilesEngine: LocalFilesEngine | null = null;
  private localFilesSigner: LocalFilesTargetSigner | null = null;
  private localFeeds: LocalFeeds | null = null;
  private httpServer: http.Server | null = null;
  /** Installed for the handlers of this process at the start. */
  private readonly whatsApp = new LocalWhatsApp({ now: () => new Date(), newId: randomUUID, print: (line) => console.log(line) });
  /** What the tasks and the page that stands for the phone read of the linked accounts. */
  private readonly linkedAccounts = {
    pools: (): readonly LocalUserPoolStore[] => this.localUserPools.map(({ store }) => store),
    businessName: async (pool: string): Promise<string | null> => businessNameOfPool(this.agentProfiles, pool),
    now: (): Date => new Date(),
  };
  /** Null until the start has read the file of the keys. */
  private stripe: LocalStripe | null = null;

  constructor(private readonly params: WaldeDevServerParams) {
    this.tasksDirectories = isLegacyParams(params) ? [params.apisDirectory] : params.tasksDirectories;
    this.servedTasks = new Map<string, ServedTask>();
    this.localTriggerTasks = new Map<string, LocalTriggerTask>();
    this.routeAuthRules = new Map<string, CloudApiAuthRule>();
    const cloudDirectory = realPathThroughMissing(path.dirname(params.environmentFile));
    this.workflows = new LocalWorkflowRuntime({
      root: path.resolve(cloudDirectory, '../..'),
      stateFolder: path.join(cloudDirectory, '.walde'),
      port: params.port,
      loader: new LocalEngineLoader('localEngineFile' in params ? params.localEngineFile : undefined),
      print: (line) => console.log(line),
      logRequest: (pathname, statusCode) => this.logRequest(pathname, statusCode),
    });
  }

  async start(): Promise<void> {
    const startedAtMs = Date.now();
    this.configureLocalNotificationRelay();
    await this.configureLocalEnvironment();
    this.presets = await this.loadPresets();
    const storeDefinitions = await this.loadStores();
    const chartDefinitions = await this.loadCharts();
    const ledgerDefinitions = await this.loadLedgers(chartDefinitions);
    const filesDefinitions = await this.loadFileStores();
    this.tools = await this.loadTools();
    this.localToolRunner = new LocalToolRunner(this.tools.map((tool) => tool.definition));
    await this.reportConnectors();
    this.localUserPools = await this.loadUserPools();
    const signingKeys = new LocalSigningKeys({
      localUserPoolRoot: this.params.localUserPoolRoot,
    });
    this.installLocalAuthSources(this.localUserPools, signingKeys);
    this.localAuthServer = this.buildLocalAuthServer(this.localUserPools, signingKeys);
    await this.localAuthServer.initialize();
    // Before any task module loads: a module that publishes an event while
    // it loads must find the dispatcher installed.
    this.installLocalEventDispatcher();
    this.installLocalCases();
    setDefaultWaldeWhatsAppGatewayFactory(this.whatsApp);
    setDefaultWaldeTaskSiteFactory(() => localTaskSite(path.dirname(this.params.environmentFile)));
    setDefaultStaffNotificationGatewayFactory(new LocalStaffNotifications({ newId: randomUUID, print: (line) => console.log(line) }));
    setDefaultSiteUserAccountsFactory(new LocalSiteUserAccountsFactory({ ...this.linkedAccounts, port: this.params.port }));
    setDefaultRunUsageGatewayFactory(new LocalRunUsage({ now: () => new Date(), print: (line) => console.log(line) }));
    const feedBroker = this.installLocalFeedBroker();
    const feedDefinitions = await this.loadFeeds();
    await this.loadTasks();
    // As in the push: after the tasks and before the workflows, which use them.
    const caseCategories = await new LocalCaseCategories(casesDirectoryBeside(this.params.storesDirectory)).load();
    this.whatsApp.templates = await new LocalWhatsAppTemplates(templatesDirectoryBeside(this.params.storesDirectory)).load();
    this.validateRoutePermissions(storeDefinitions, chartDefinitions, ledgerDefinitions, filesDefinitions, feedDefinitions);
    this.validateAndSummarizeRouteAuth();
    await new LocalContainerPools(new BundleBuilder({ maxEntryPointsPerBuild: MAX_BUNDLE_ENTRY_POINTS_PER_BUILD }), LOCAL_SITE_ID)
      .report({ poolTasks: this.poolTasks, runtimes: this.runtimesByTaskName });
    this.localFeeds = this.serveFeeds(feedDefinitions, feedBroker);
    this.localSkills = new LocalSkills({
      skillsDirectory: skillsDirectoryBeside(this.params.storesDirectory),
      projectTools: this.tools.map(({ definition }) => definition),
      displayPath: (filePath: string): string => this.displayPath(filePath),
    });
    // Late, because it waits for a broken skill to be corrected; `stop()` ends the wait.
    if (!await this.localSkills.start()) {
      return;
    }
    // Behind the skills, which the agents list; the workflows name the steps.
    const localSteps = await checkLocalAgents({
      agentsDirectory: agentsDirectoryBeside(this.params.storesDirectory),
      stepsDirectory: stepsDirectoryBeside(this.params.storesDirectory),
      connectorsDirectory: connectorsDirectoryBeside(this.params.storesDirectory),
      projectTools: this.tools.map(({ definition }) => definition),
      projectSkills: this.localSkills.definitions(),
      displayPath: (filePath: string): string => this.displayPath(filePath),
    });
    this.agentProfiles = localSteps.profiles;
    await this.loadWorkflows(localSteps, caseCategories);

    const server = http.createServer(async (request, response) => {
      await this.handleRequest(request, response);
    });
    server.on('upgrade', (request, socket, head) => {
      if (this.localFeeds?.handleUpgrade(request, socket, head) !== true) {
        socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      }
    });
    this.httpServer = server;

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.params.port, () => {
        resolve();
      });
    });
    await this.workflows.recover();
    this.followStripe(startedAtMs);
  }

  async stop(): Promise<void> {
    this.workflows.stop();
    this.stripe?.stop();
    this.localSkills?.stop();
    if (this.httpServer === null) {
      return;
    }
    const server = this.httpServer;
    this.httpServer = null;
    this.localFeeds?.stop();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }

  /** Runs beside the server, which does not wait for Stripe. */
  private followStripe(startedAtMs: number): void {
    const names = new Map(STRIPE_EVENT_TYPES.map((type) => [stripeEventName(type), type]));
    const heard = [...this.localTriggerTasks.values()]
      .map(({ triggers }) => triggers.flatMap(({ eventName }) => names.get(eventName ?? '') ?? []))
      .filter((types) => types.length > 0);
    // The lines of Stripe say what happened, so the dispatcher writes none.
    const dispatcher = this.localEventDispatcherOver(() => undefined);
    void this.stripe?.start({
      startedAtMs,
      receivers: {
        tasks: heard.length,
        types: [...new Set(heard.flat())],
        deliver: async (event) => {
          const { envelope } = WaldeCloudEvent.forApplication({ siteId: LOCAL_SITE_ID, name: stripeEventName(event.type), data: { ...event }, id: event.id, time: event.createdAt, source: PLATFORM_EVENT_SOURCE });
          for (const { task, outcome, deadLetter } of await dispatcher.dispatch({ envelope })) {
            console.log(`[stripe] ${event.type} ${event.id} -> ${task}: ${describeTriggerOutcome(outcome, deadLetter)}`);
          }
        },
      },
    }).catch((error: unknown) => {
      console.log(`Stripe: walde dev no longer reads events: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  /** The cases that a handler reaches through `this.cloud()` are those of the engine, never those of a site. */
  private installLocalCases(): void {
    setDefaultWaldeTaskCaseRepositoryFactory(new LocalTaskCaseRepositoryFactory({
      engine: this.workflows.engineForTasks,
      fetchImpl: async (input, init) => await globalThis.fetch(input, init),
      pause: async (ms, signal) => await pause(ms, undefined, { signal }),
    }));
  }

  /**
   * Installs the local event dispatcher through the cloud factory's
   * composition seam, so an application event a handler publishes under
   * `walde dev` — through `this.context.cloud.events().emit(...)`, which the
   * local configuration routes to `ConsoleEventPublisher` — is delivered to
   * the tasks of this process that subscribe to its name, as a deployed
   * site delivers it through its queues. The tasks are read at each
   * dispatch, since they are loaded after this runs.
   */
  private installLocalEventDispatcher(): void {
    this.eventDispatcher = this.localEventDispatcherOver((line) => console.log(line));
    setLocalEventDispatcher(this.eventDispatcher);
  }

  private localEventDispatcherOver(log: (line: string) => void): LocalEventDispatcher {
    return new LocalEventDispatcher({
      workflows: this.workflows,
      subscribers: (): readonly LocalEventSubscriber[] => [...this.localTriggerTasks.values()]
        .map((localTask) => ({
          taskName: localTask.taskName,
          taskConstructor: localTask.taskConstructor,
          timeoutSeconds: localTask.timeoutSeconds,
          eventTriggers: localTask.triggers
            .filter((trigger): trigger is LocalTrigger & { readonly eventName: string } => trigger.kind === 'event' && trigger.eventName !== undefined)
            .map((trigger) => ({ id: trigger.id, name: trigger.eventName })),
        }))
        .filter((subscriber) => subscriber.eventTriggers.length > 0),
      userPools: (): readonly WaldeUserPoolClass[] => this.localUserPools.map((entry) => entry.definition.poolClass),
      deadLetterRoot: this.deadLetterRoot(),
      displayPath: (targetPath: string): string => this.displayPath(targetPath),
      log,
    });
  }

  /**
   * Stand in for the deploy path's notification configuration so the
   * documented no-argument `MakeWaldeCloud()` works locally: the deploy path
   * injects `WALDE_NOTIFICATION_TOPIC_ARN` / `WALDE_TENANT_ID` into every
   * user Cloud Lambda, and this process runs the same handlers with neither
   * set — every local notification would otherwise fail with a
   * `WaldeConfigurationError`. The local sentinel source is injected through
   * the factory's composition seam (dependency injection — the environment
   * is never written), so the environment-loading code is not exercised in
   * local dev; the sentinel ARN it carries routes publishes to the
   * log-based `ConsoleEventPublisher` (see `local-notification-relay.ts`).
   * A developer who exported a real topic ARN keeps the environment
   * source — the real (SNS) publish path.
   */
  private configureLocalNotificationRelay(): void {
    if (process.env.WALDE_NOTIFICATION_TOPIC_ARN) {
      console.log(
        'Notification relay: WALDE_NOTIFICATION_TOPIC_ARN is set in the environment; MakeWaldeCloud() will publish to it.'
      );
      return;
    }

    setDefaultWaldeCloudConfigSource(new LocalWaldeCloudConfigSource());
    console.log(
      'Notification relay: local mode — MakeWaldeCloud() notifications are logged to this console instead of emailed.'
    );
  }

  /**
   * Reads `dev/cloud/.env.local` (when present) and installs
   * `LocalConfigurationSource` so declared variables and secrets resolve
   * without touching `process.env` or calling AWS Parameter Store. Never
   * prints any value.
   */
  private async configureLocalEnvironment(): Promise<void> {
    const parser = new DotEnvFileParser();
    const parsed = await parser.readFile(this.params.environmentFile);
    const shownPath = this.displayPath(this.params.environmentFile);
    setDefaultWaldeConfigurationSource(
      new LocalConfigurationSource({
        entries: parsed.entries,
        localFilePath: shownPath,
      }),
    );
    if (parsed.exists) {
      const nameList = parsed.names.length > 0 ? parsed.names.join(', ') : '(empty)';
      console.log(`Local environment: loaded ${parsed.names.length} entries from ${shownPath} (${nameList})`);
    } else {
      console.log(`Local environment: no local configuration file found (${shownPath}).`);
    }
    this.installLocalStripe(parsed.entries, shownPath);
  }

  /** @throws WaldeConfigurationError for a live key, which ends the start */
  private installLocalStripe(entries: ReadonlyMap<string, string>, keysFile: string): void {
    this.stripe = new LocalStripe({
      keys: readLocalStripeKeys(entries),
      keysFile,
      siteId: LOCAL_SITE_ID,
      address: ('stripeAddress' in this.params ? this.params.stripeAddress : undefined) ?? STRIPE_ADDRESS,
      fetchImpl: async (input, init) => await globalThis.fetch(input, init),
      nowMs: () => Date.now(),
      print: (line) => console.log(line),
      pause: async (ms, signal) => { await pause(ms, undefined, { signal }).catch(() => undefined); },
    });
    setDefaultWaldeStripeGatewayFactory(this.stripe);
  }

  /**
   * Load every store file with the rule the task directories use and
   * validate each with the same reader the push uses, so a store the push
   * would refuse never starts under `walde dev` either. The local engine is
   * installed through the composition seam before any handler module loads,
   * serving exactly the stores this directory defines: a handler naming any
   * other store is refused by name when its operation resolves.
   */
  private async loadStores(): Promise<StoreDefinition[]> {
    const reader = new StoreDefinitionReader();
    const definitions: StoreDefinition[] = [];
    const filesByName = new Map<string, string>();

    for (const filePath of await listStoreFiles(this.params.storesDirectory)) {
      const loadedModule: unknown = await import(pathToFileURL(filePath).href);
      const definition = reader.fromModule(loadedModule as object, filePath);
      this.claimName(filesByName, 'store', definition.name, filePath);
      definitions.push(definition);
      console.log(`Local store: ${definition.name} (${this.displayPath(path.join(this.params.localStoreRoot, definition.name))})`);
    }
    // A store a preset lists joins the project's stores, counted once by
    // class identity.
    for (const preset of this.presets) {
      for (const storeClass of preset.stores) {
        if (definitions.some((definition) => definition.storeClass === storeClass)) {
          continue;
        }
        const definition = this.namingPresetFile(preset, () => reader.fromClass(storeClass));
        this.claimName(filesByName, 'store', definition.name, preset.filePath);
        definitions.push(definition);
        console.log(`Local store: ${definition.name} from preset ${preset.name} (${this.displayPath(path.join(this.params.localStoreRoot, definition.name))})`);
      }
    }

    setDefaultWaldeStoreEngineFactory(new LocalFileStoreEngineFactory({ root: this.params.localStoreRoot, definitions }));
    return definitions;
  }

  /**
   * Load every chart file of `dev/cloud/src/charts`, beside the stores
   * directory, with the reader the push uses. A chart's accounts live in the
   * local engine under `<localStoreRoot>/.chart/<name>`, which the local
   * factory already serves for any resource kind other than `store`.
   */
  private async loadCharts(): Promise<ChartDefinition[]> {
    const reader = new ChartDefinitionReader();
    const definitions: ChartDefinition[] = [];
    const chartsDirectory = path.join(path.dirname(this.params.storesDirectory), 'charts');
    for (const filePath of await listChartFiles(chartsDirectory)) {
      const loadedModule: unknown = await import(pathToFileURL(filePath).href);
      const definition = reader.fromModule(loadedModule as object, filePath);
      definitions.push(definition);
      console.log(`Local chart: ${definition.name} (${this.displayPath(path.join(this.params.localStoreRoot, '.chart', definition.name))})`);
    }
    return definitions;
  }

  /**
   * Load every ledger file of `dev/cloud/src/ledgers`, beside the stores
   * directory, with the reader the push uses, and refuse a ledger whose
   * chart is not one of the loaded chart classes. A ledger's journal and
   * balances live in the local engine under `<localStoreRoot>/.ledger/`.
   */
  private async loadLedgers(chartDefinitions: readonly ChartDefinition[]): Promise<LedgerDefinition[]> {
    const reader = new LedgerDefinitionReader();
    const definitions: LedgerDefinition[] = [];
    const ledgersDirectory = path.join(path.dirname(this.params.storesDirectory), 'ledgers');
    for (const filePath of await listLedgerFiles(ledgersDirectory)) {
      const loadedModule: unknown = await import(pathToFileURL(filePath).href);
      const definition = reader.fromModule(loadedModule as object, filePath);
      if (!chartDefinitions.some((chart) => chart.chartClass === definition.chart.chartClass)) {
        throw new WaldeConfigurationError(
          `Ledger file "${filePath}" names the chart class "${definition.chart.chartClass.name}", which is not a chart of the project: a ledger's chart must be the class exported by a file under dev/cloud/src/charts, imported from that file.`,
          { filePath, chartClass: definition.chart.chartClass.name },
        );
      }
      definitions.push(definition);
      console.log(`Local ledger: ${definition.name} on chart ${definition.chart.name} (${this.displayPath(path.join(this.params.localStoreRoot, '.ledger', `${definition.name}-journal`))})`);
    }
    return definitions;
  }

  /**
   * Load every file store file of `dev/cloud/src/files`, beside the stores
   * directory, with the reader the push uses, and install the local engine
   * and signer through the composition seams before any handler module
   * loads. Each store keeps its files under
   * `dev/cloud/.walde/files/<store>/<path>`, the `files` directory beside
   * the local store root, and a download target is an address of this
   * server, `/_walde/files/<store>/<path>`, signed under a key the process
   * generates at start.
   */
  private async loadFileStores(): Promise<FilesDefinition[]> {
    const reader = new FilesDefinitionReader();
    const definitions: FilesDefinition[] = [];
    const filesByName = new Map<string, string>();
    const root = this.localFilesRoot();
    for (const filePath of await listFileStoreFiles(filesDirectoryBeside(this.params.storesDirectory))) {
      const loadedModule: unknown = await import(pathToFileURL(filePath).href);
      const definition = reader.fromModule(loadedModule as object, filePath);
      this.claimName(filesByName, 'file store', definition.name, filePath);
      definitions.push(definition);
      console.log(`Local file store: ${definition.name} (${this.displayPath(path.join(root, definition.name))})`);
    }
    const now = (): Date => new Date();
    this.fileStores = new Map(definitions.map((definition) => [definition.name, definition]));
    this.localFilesEngine = new LocalFilesEngine({ root, now });
    this.localFilesSigner = new LocalFilesTargetSigner({
      origin: `http://localhost:${this.params.port}`,
      key: generateLocalFilesSigningKey(),
      now,
    });
    setDefaultWaldeFilesEngineFactory(new LocalFilesEngineFactory({ root, definitions, now }));
    setDefaultWaldeFilesTargetSigner(this.localFilesSigner);
    return definitions;
  }

  /**
   * Load every tool file of `dev/cloud/src/tools`, beside the stores
   * directory, with the reader the push uses, so a tool the push would
   * refuse never starts under `walde dev`.
   */
  private async loadTools(): Promise<LoadedLocalTool[]> {
    const reader = new ReadToolsModule(new ToolDefinitionReader());
    const tools: LoadedLocalTool[] = [];
    for (const filePath of await listToolFiles(toolsDirectoryBeside(this.params.storesDirectory))) {
      const definition = reader.execute(await importCloudModule(filePath), filePath);
      tools.push({ definition, filePath });
      console.log(`Local tool: ${definition.toolName}  ${this.displayPath(filePath)}  (walde tool run ${definition.fileName} --data <json>)`);
    }
    return tools;
  }

  /** Connectors are not served locally: a test runs their tools. */
  private async reportConnectors(): Promise<void> {
    const filePaths = await listConnectorFiles(connectorsDirectoryBeside(this.params.storesDirectory));
    if (filePaths.length > 0) {
      const names = filePaths.map((filePath) => path.parse(filePath).name).join(', ');
      console.log(`Connectors do not run locally: ${names}. Test a tool with invokeConnectorTool.`);
    }
  }

  /** Installs what carries a feed's messages under `walde dev`, before any task that publishes loads. */
  private installLocalFeedBroker(): LocalFeedBroker {
    const broker = new LocalFeedBroker({ nowMs: () => Date.now(), log: (line) => console.log(line) });
    setDefaultWaldeFeedPublisherFactory(broker);
    return broker;
  }

  /**
   * Load every feed file of `dev/cloud/src/feeds`, beside the stores
   * directory, with the reader the push uses, so a feed the push would
   * refuse never starts under `walde dev`.
   */
  private async loadFeeds(): Promise<FeedDefinition[]> {
    const reader = new FeedDefinitionReader();
    const definitions: FeedDefinition[] = [];
    for (const filePath of await listFeedFiles(feedsDirectoryBeside(this.params.storesDirectory))) {
      const loadedModule: unknown = await import(pathToFileURL(filePath).href);
      definitions.push(reader.fromModule(loadedModule as object, filePath));
    }
    return definitions;
  }

  /**
   * Serves the feeds to the pages of this machine, each with its rule read
   * against the local pools and through the gate a deployed site runs, and
   * prints who may listen to which.
   */
  private serveFeeds(definitions: readonly FeedDefinition[], broker: LocalFeedBroker): LocalFeeds {
    const pools = this.authPoolEntries();
    const feeds = definitions.map((definition) => {
      const file = feedFilePath(definition.name);
      return { definition, rule: readAuthRule({ owner: definition.feed, pools, source: { label: `${file}: feed "${definition.name}"`, filePath: file } }) };
    });
    const localFeeds = new LocalFeeds({
      feeds,
      port: this.params.port,
      broker,
      admission: makeFeedAdmission(
        { feeds: definitions.map((definition) => definition.feedClass), userPools: pools.map((pool) => pool.poolClass) },
        getDefaultWaldeAuthSources(),
      ),
      clock: new SystemClock(),
      log: (line) => console.log(line),
    });
    const summary = localFeeds.summary();
    if (summary !== '') {
      console.log(summary);
    }
    return localFeeds;
  }

  /** `dev/cloud/.walde/files`: the `files` directory beside the local store root. */
  private localFilesRoot(): string {
    return path.join(path.dirname(this.params.localStoreRoot), 'files');
  }

  /**
   * The files route of `walde dev`, `/_walde/files/<store>/<path>`:
   *
   * - `GET` or `HEAD` serves a file: a public store's without a token, as
   *   the site's distribution does, and a private store's with the token of
   *   a download target a handler minted (`?waldeExpires=&waldeToken=`).
   * - `POST` takes an upload with the form of an upload target a handler
   *   minted, enforcing what the storage enforces of a POST policy.
   * - `OPTIONS` answers the preflight of a page on another origin.
   *
   * A token that does not verify, or an expiry in the past, answers `403`;
   * an upload whose size or content type the store refuses answers `400`;
   * a store the files directory does not define or a missing file answers
   * `404`.
   */
  private async handleFilesRequest(request: http.IncomingMessage, requestPath: string, method: string, response: http.ServerResponse): Promise<void> {
    const url = new URL(requestPath, 'http://localhost');
    const segments = url.pathname.slice(LOCAL_FILES_ROUTE_PREFIX.length).split('/').map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return '';
      }
    });
    const [store, ...pathSegments] = segments;
    const filePath = pathSegments.join('/');
    const signer = this.localFilesSigner;
    const engine = this.localFilesEngine;
    const definition = this.fileStores.get(store ?? '');
    const refuse = (statusCode: number, error: string, code?: string): void => {
      response.statusCode = statusCode;
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('Access-Control-Allow-Origin', '*');
      if (code === undefined) {
        response.setHeader('Content-Type', 'text/plain; charset=utf-8');
        response.end(error);
      } else {
        // The storage answers a refused upload with an S3 error document; the
        // SDK's upload reads the same shape from both.
        response.setHeader('Content-Type', 'application/xml');
        response.end(`<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>${error}</Message></Error>`);
      }
      this.logRequest(url.pathname, statusCode);
    };
    if (method === 'OPTIONS') {
      response.statusCode = 204;
      response.setHeader('Access-Control-Allow-Origin', '*');
      response.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST');
      response.setHeader('Access-Control-Allow-Headers', '*');
      response.end();
      this.logRequest(url.pathname, 204);
      return;
    }
    if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') {
      refuse(404, 'Not found');
      return;
    }
    if (signer === null || engine === null) {
      refuse(404, 'Not found');
      return;
    }
    if (method === 'POST') {
      await this.handleFilesUpload({ request, response, url, store: store ?? '', filePath, definition, signer, engine, refuse });
      return;
    }
    const publicRead = definition !== undefined && definition.access === 'public'
      && !url.searchParams.has('waldeToken') && !url.searchParams.has('waldeExpires');
    if (!publicRead) {
      const verified = signer.verify({
        store: store ?? '',
        path: filePath,
        expires: url.searchParams.get('waldeExpires') ?? '',
        token: url.searchParams.get('waldeToken') ?? '',
      });
      if (!verified) {
        refuse(403, 'Forbidden: the download target is not valid or has expired.');
        return;
      }
    }
    if (definition === undefined) {
      refuse(404, 'Not found');
      return;
    }
    try {
      definition.validatePath(filePath);
    } catch {
      refuse(404, 'Not found');
      return;
    }
    let found: Awaited<ReturnType<LocalFilesEngine['metadataOf']>>;
    let body: Buffer | null = null;
    try {
      found = await engine.metadataOf({ store: definition.name, path: filePath });
      if (found.isSome() && method === 'GET') {
        body = await fs.readFile(engine.fileOf({ store: definition.name, path: filePath }));
      }
    } catch (error) {
      // A damaged sidecar or an unreadable file: the developer reads why in the terminal.
      console.log(`Local file store ${definition.name}: serving "${filePath}" failed: ${error instanceof Error ? error.message : String(error)}`);
      refuse(500, 'The local file could not be read.');
      return;
    }
    if (found.isNone()) {
      refuse(404, 'Not found');
      return;
    }
    const contentType = found.value.metadata.contentType;
    response.statusCode = 200;
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Length', String(found.value.size));
    response.setHeader('Access-Control-Allow-Origin', '*');
    if (publicRead) {
      // The headers the site's distribution adds to a public file.
      response.setHeader('X-Content-Type-Options', 'nosniff');
      if (!PUBLIC_INLINE_CONTENT_TYPES.includes(contentType.split(';')[0].trim().toLowerCase())) {
        response.setHeader('Content-Disposition', 'attachment');
      }
    }
    response.end(body ?? undefined);
    this.logRequest(url.pathname, 200);
  }

  /**
   * Take an upload posted with a local upload target: refuse a body whose
   * `Content-Length` is over the store's `maxSizeBytes` (plus the form's
   * own bytes) before reading it, read the form, verify the token and the
   * expiry (`403`), check the file part's size and the signed content type
   * against the store (`400`), and store the file under the signed content
   * type, answering `204` as the storage does.
   */
  private async handleFilesUpload(input: {
    readonly request: http.IncomingMessage;
    readonly response: http.ServerResponse;
    readonly url: URL;
    readonly store: string;
    readonly filePath: string;
    readonly definition: FilesDefinition | undefined;
    readonly signer: LocalFilesTargetSigner;
    readonly engine: LocalFilesEngine;
    readonly refuse: (statusCode: number, error: string, code?: string) => void;
  }): Promise<void> {
    const { request, response, url, store, filePath, definition, signer, engine, refuse } = input;
    if (definition === undefined) {
      refuse(404, 'Not found');
      return;
    }
    const declaredLength = Number(request.headers['content-length']);
    if (request.headers['content-length'] === undefined || !Number.isInteger(declaredLength) || declaredLength < 0) {
      refuse(400, 'An upload carries a Content-Length.', 'MissingContentLength');
      return;
    }
    if (declaredLength > definition.maxSizeBytes + LOCAL_UPLOAD_FORM_OVERHEAD_BYTES) {
      request.resume();
      refuse(400, `Your proposed upload exceeds the maximum allowed size of ${definition.maxSizeBytes} bytes.`, 'EntityTooLarge');
      return;
    }
    const boundary = multipartBoundaryOf(request.headers['content-type']);
    if (boundary === null) {
      request.resume();
      refuse(400, 'An upload is a multipart/form-data form.', 'MalformedPOSTRequest');
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(chunk as Buffer);
    }
    const form = readMultipartForm(Buffer.concat(chunks), boundary);
    if (form === null || form.file === null) {
      refuse(400, 'The body of your POST request is not well-formed multipart/form-data with a file field.', 'MalformedPOSTRequest');
      return;
    }
    const contentType = form.fields.get(LOCAL_UPLOAD_FIELDS.contentType) ?? '';
    const verified = signer.verifyUpload({
      store,
      path: filePath,
      expires: form.fields.get(LOCAL_UPLOAD_FIELDS.expires) ?? '',
      token: form.fields.get(LOCAL_UPLOAD_FIELDS.token) ?? '',
      contentType,
    });
    if (!verified) {
      refuse(403, 'Invalid according to Policy: the upload target is not valid or has expired.', 'AccessDenied');
      return;
    }
    const size = form.file.bytes.byteLength;
    if (size > definition.maxSizeBytes) {
      refuse(400, `Your proposed upload exceeds the maximum allowed size of ${definition.maxSizeBytes} bytes.`, 'EntityTooLarge');
      return;
    }
    if (size < 1) {
      refuse(400, 'Your proposed upload is smaller than the minimum allowed size of 1 byte.', 'EntityTooSmall');
      return;
    }
    if (definition.validateContentType(contentType, filePath) !== null) {
      refuse(400, `The file store "${definition.name}" does not accept the content type "${contentType}".`, 'InvalidPolicyDocument');
      return;
    }
    const stored = await engine.put({ store: definition.name, prefix: definition.prefix, path: filePath, body: new Uint8Array(form.file.bytes), contentType });
    if (stored.isErr()) {
      console.log(`Local file store ${definition.name}: storing "${filePath}" failed: ${stored.unwrapErr().message}`);
      refuse(500, 'The local file could not be stored.');
      return;
    }
    response.statusCode = 204;
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.end();
    this.logRequest(url.pathname, 204);
  }

  /**
   * Load every user pool file, apply the default rule and the 10-pool count
   * rule, reconcile each pool's local directory under `localUserPoolRoot`, and
   * log one line per pool before any handler module loads.
   */
  private async loadUserPools(): Promise<LoadedLocalUserPool[]> {
    const reader = new UserPoolDefinitionReader();
    const entries: Array<{ definition: UserPoolDefinition; filePath: string }> = [];

    const filesByName = new Map<string, string>();
    for (const filePath of await listUserPoolFiles(this.params.userPoolsDirectory)) {
      const loadedModule: unknown = await import(pathToFileURL(filePath).href);
      const definition = reader.fromModule(loadedModule as object, filePath);
      this.claimName(filesByName, 'user pool', definition.name, filePath);
      entries.push({ definition, filePath });
    }
    // A pool a preset lists counts toward the project's pools, once by class
    // identity, before the default rule and the ten-pool cap apply.
    for (const preset of this.presets) {
      for (const poolClass of preset.userPools) {
        if (entries.some((entry) => entry.definition.poolClass === poolClass)) {
          continue;
        }
        const definition = this.namingPresetFile(preset, () => reader.fromClass(poolClass));
        this.claimName(filesByName, 'user pool', definition.name, preset.filePath);
        entries.push({ definition, filePath: preset.filePath });
      }
    }

    const defaultPoolName = resolveDefaultUserPool(
      entries.map(({ definition, filePath }) => ({
        name: definition.name,
        declaredDefault: definition.default,
        filePath: this.displayPath(filePath),
      })),
    );

    const sorted = [...entries].sort((left, right) =>
      left.definition.name.localeCompare(right.definition.name),
    );
    const loaded: LoadedLocalUserPool[] = [];
    for (const { definition } of sorted) {
      const poolDir = path.join(this.params.localUserPoolRoot, definition.name);
      const store = new LocalUserPoolStore(poolDir, definition);
      const metadata = await store.reconcile();
      const identity = new LocalUserPoolIdentity({
        poolName: definition.name,
        userPoolId: metadata.userPoolId,
        clientId: metadata.clientId,
        port: this.params.port,
      });
      loaded.push({
        definition,
        metadata,
        identity,
        store,
        isDefault: defaultPoolName !== null && definition.name === defaultPoolName,
      });
      console.log(`Local user pool: ${definition.name} (${this.displayPath(poolDir)})`);
    }

    setDefaultWaldeUserPoolAdminEngineFactory(
      new LocalFileUserPoolAdminEngineFactory({
        root: this.params.localUserPoolRoot,
        definitions: loaded.map((entry) => entry.definition),
      }),
    );

    return loaded;
  }

  private installLocalAuthSources(
    pools: readonly LoadedLocalUserPool[],
    signingKeys: LocalSigningKeys,
  ): void {
    const poolsByName = new Map<string, RuntimeUserPoolConfig>();
    const poolsByIssuer = new Map<string, string>();
    for (const entry of pools) {
      poolsByName.set(entry.definition.name, {
        name: entry.definition.name,
        userPoolId: entry.identity.userPoolId,
        region: entry.identity.region,
        issuer: entry.identity.issuer,
        clientId: entry.identity.clientId,
      });
      poolsByIssuer.set(entry.identity.issuer, entry.definition.name);
    }

    setDefaultWaldeAuthSources({
      configSource: {
        getPool(poolName: string): RuntimeUserPoolConfig {
          const found = poolsByName.get(poolName);
          if (found === undefined) {
            throw new WaldeConfigurationError(
              `Local dev server has no user pool configuration for '${poolName}'.`,
              { poolName },
            );
          }
          return found;
        },
      },
      keySource: {
        async getKey({ poolName, issuer, kid }): Promise<JsonWebKeyMaterial | null> {
          const resolvedPool = poolsByIssuer.get(issuer) ?? poolName;
          const doc = await signingKeys.jwks(resolvedPool);
          const match = doc.keys.find((key) => key.kid === kid);
          return match ?? null;
        },
      },
    });
  }

  private buildLocalAuthServer(
    pools: readonly LoadedLocalUserPool[],
    signingKeys: LocalSigningKeys,
  ): LocalAuthServer {
    const clock = new SystemClock();
    const srpCrypto = new WebCryptoSrpCrypto();
    return new LocalAuthServer({
      pools: pools.map((entry) => ({
        definition: entry.definition,
        identity: entry.identity,
        store: entry.store,
      })),
      signingKeys,
      tokenIssuer: new LocalTokenIssuer(signingKeys, clock),
      stateStore: new LocalAuthStateStore(),
      totp: new LocalTotp(),
      srpServer: new CognitoSrpServer(srpCrypto),
      srpClient: new CognitoSrpClient(srpCrypto),
      verifierFactory: new SrpVerifierFactory(srpCrypto),
      authConsole: new LocalAuthConsole(),
      clock,
    });
  }

  private buildLocalUserPoolsManifest(): Record<string, unknown> {
    return {
      apiVersion: LOCAL_USER_POOL_API_VERSION,
      pools: this.localUserPools.map(({ definition, identity, isDefault }) => ({
        name: definition.name,
        default: isDefault,
        region: identity.region,
        userPoolId: identity.userPoolId,
        clientId: identity.clientId,
        endpoint: identity.endpoint,
        selfSignUp: definition.selfSignUp,
        mfa: definition.mfa,
        passwordPolicy: { ...definition.passwordPolicy },
        attributes: definition.attributes.map((attribute) => ({
          name: attribute.name,
          claim: attribute.cognitoName,
          type: attribute.type,
          required: attribute.required,
        })),
        // The local OAuth endpoints stand in for the Cognito domain of a pool with an identity provider.
        federation: definition.identityProviders.map((provider) => ({
          provider: provider.kind,
          authorizeUrl: `${identity.endpoint}/oauth2/authorize`,
          tokenUrl: `${identity.endpoint}/oauth2/token`,
          callbackPath: definition.oauthCallbackPath,
        })),
      })),
      apis: buildPublicManifestApis(
        [...this.routeAuthRules.entries()].map(([name, auth]) => ({ name, auth, path: this.servedTasks.get(name)?.path ?? name })),
      ),
    };
  }

  /**
   * A path as the developer reads it: relative to the working directory
   * when it lies inside it — `walde dev` runs the server from the workspace
   * root — and absolute otherwise. The server knows nothing about the
   * workspace beyond the directories it was given.
   */
  private displayPath(targetPath: string): string {
    // Both sides are resolved to their real paths: a working directory
    // reached through a symlink, as a temporary directory often is, would
    // otherwise look unrelated to a path inside it.
    const cwd = realPathThroughMissing(process.cwd());
    const target = realPathThroughMissing(targetPath);
    const relative = path.relative(cwd, target);
    return relative === '' || relative.startsWith('..') ? targetPath : relative.split(path.sep).join('/');
  }

  /**
   * Every task file of the task directories, loaded by URL and matched to
   * its route name: `.ts` files, `index.ts` excluded, the rule the stores
   * directory uses too. A task is the export named after its file in
   * PascalCase; a file of the legacy directory that exports its handler
   * under another name is still found, as it always was. Two files naming
   * one task cannot both be served at one route, so the server refuses to
   * start and names both.
   *
   * An API task gets its route, at the path it declares or at its name. A
   * path the push refuses, or two APIs whose paths cannot live together,
   * refuse the start with the push's message. A plain
   * task — a class that extends `WaldeTask` — has none: `walde dev` has no
   * scheduler and no deployed subscriptions, so it is kept with the triggers
   * it declares, one `Local trigger:` line is printed per trigger with the
   * command that delivers it, and the task is instantiated again each time
   * one runs. A task whose triggers break the push's rules refuses to start
   * with the push's message, so what `walde dev` serves is what a push
   * accepts.
   */
  private async loadTasks(): Promise<void> {
    const filesByName = new Map<string, string>();
    await this.loadTaskFiles(filesByName);
    this.loadPresetApis(filesByName);
    const served = [...this.servedTasks.values()];
    assertCloudApiPaths(served.map((task) => ({ name: task.taskName, path: task.path, file: this.displayPath(task.filePath) })));
    this.servedTasksByPath.clear();
    for (const task of served) {
      this.servedTasksByPath.set(task.path, task);
    }
  }

  /**
   * Checks the workflows of `dev/cloud/src/workflows`, beside the stores
   * directory, and refuses a plain task that neither a trigger nor a step
   * starts, as the push does. A job or a task of a container pool may wait
   * for its workflow.
   */
  private async loadWorkflows({ steps, profiles }: LocalSteps, caseCategories: ProjectCaseCategories | null): Promise<void> {
    const taskTimeouts = new Map([...this.runtimesByTaskName].map(([name, { timeoutSeconds }]) => [name, timeoutSeconds]));
    const workflows = await new LocalWorkflows(workflowsDirectoryBeside(this.params.storesDirectory)).load({
      ...{ projectTasks: this.projectTasks, projectSteps: namedStepClassesOf(steps), caseCategories, taskTimeouts },
    });
    const stepTasks = taskNamesOfSteps(workflows.map(({ compiled }) => compiled));
    for (const [taskName, filePath] of this.filesWithoutTrigger) {
      // The push warns about a job or a pool task that nothing starts, and deploys it.
      if (!stepTasks.has(taskName) && !this.runsInContainer(taskName)) {
        throw plainTaskWithoutTrigger(this.displayPath(filePath));
      }
    }
    this.workflows.open({
      ...{ workflows, categoryPaths: caseCategories?.paths ?? null, steps, profiles },
      tasks: new Map(this.projectTasks.flatMap(({ name, taskClass }): [string, LocalStepTask][] => {
        const runtime = this.runtimesByTaskName.get(name);
        return runtime === undefined
          ? []
          : [[name, { taskConstructor: taskClass as TaskConstructor, defaultTaskKind: this.servedTasks.get(name)?.defaultTaskKind ?? 'task', runtime }]];
      })),
      userPools: new Map(this.localUserPools.map(({ definition: { name, poolClass }, store }) => [
        name, { poolClass, hasUser: async (userId: string): Promise<boolean> => (await store.findBySub(userId)).isSome() },
      ])),
    });
    this.workflowRoutes = this.workflows.routes();
  }

  /** Whether a loaded task is a job or belongs to a container pool: it costs nothing while it waits. */
  private runsInContainer(taskName: string): boolean {
    const kind = this.runtimesByTaskName.get(taskName)?.kind;
    return kind === 'job' || kind === 'container-pool';
  }

  /** The members of a served API that say where it answers, read from its class as the push reads them. */
  private routeOf(instance: unknown, name: string, filePath: string): Pick<ServedTask, 'path' | 'hasCustomPath'> {
    const { path: apiPath, declared } = readDeclaredApiPath({ instance, name, file: this.displayPath(filePath) });
    return { path: apiPath, hasCustomPath: declared };
  }

  /**
   * Read every preset file of the presets directory with the reader the push
   * uses, so a preset the push would refuse never starts under `walde dev`.
   */
  private async loadPresets(): Promise<PresetDefinition[]> {
    const presetsDirectory = (isLegacyParams(this.params) ? undefined : this.params.presetsDirectory)
      ?? presetsDirectoryBeside(this.params.userPoolsDirectory);
    const presets: PresetDefinition[] = [];
    for (const filePath of await listPresetFiles(presetsDirectory)) {
      const loadedModule: unknown = await import(pathToFileURL(filePath).href);
      const preset = readPresetModule(loadedModule as object, filePath);
      presets.push(preset);
      console.log(`Local preset: ${preset.name} (${this.displayPath(filePath)})`);
    }
    return presets;
  }

  /**
   * Mount every API a preset contributes at `/_walde/api/<preset>-<key>`,
   * or at the path its class declares: the route the deployed task serves. A task file of the same name is
   * refused, as the push refuses it.
   */
  private loadPresetApis(filesByName: Map<string, string>): void {
    for (const preset of this.presets) {
      for (const api of preset.apis) {
        this.claimName(filesByName, 'task', api.name, preset.filePath);
        const instance = new api.apiClass();
        this.refuseReservedTaskName(api.name, preset.filePath);
        this.servedTasks.set(api.name, {
          taskConstructor: api.apiClass as unknown as TaskConstructor,
          taskName: api.name,
          defaultTaskKind: 'api',
          filePath: preset.filePath,
          ...this.routeOf(instance, api.name, preset.filePath),
          timeoutSeconds: this.timeoutSecondsOf(instance, preset.filePath, api.name, ['http-api']),
        });
      }
    }
  }

  /** Refuses a second file declaring a store, pool or task name, naming both. */
  private claimName(filesByName: Map<string, string>, kind: string, name: string, filePath: string): void {
    const seen = filesByName.get(name);
    if (seen !== undefined) {
      throw new WaldeConfigurationError(
        `The files "${this.displayPath(seen)}" and "${this.displayPath(filePath)}" both declare the ${kind} "${name}"; a ${kind} name belongs to one file.`,
        { files: [seen, filePath], name },
      );
    }
    filesByName.set(name, filePath);
  }

  /** Refuses the task name the push gives the gate of the site's feeds, as the push does. */
  private refuseReservedTaskName(taskName: string, filePath: string): void {
    if (taskName === FEED_GATE_TASK_NAME) {
      throw new WaldeConfigurationError(`${this.displayPath(filePath)}: the task name "${FEED_GATE_TASK_NAME}" is reserved to the platform.`, { file: filePath, name: taskName });
    }
    const refusal = refusedTaskNameReason(taskName);
    if (refusal !== null) {
      throw new WaldeConfigurationError(`${this.displayPath(filePath)}: ${refusal}`, { file: filePath, name: taskName });
    }
  }

  /** Runs a reader on a class a preset lists, naming the preset file in a refusal. */
  private namingPresetFile<T>(preset: PresetDefinition, read: () => T): T {
    try {
      return read();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new WaldeConfigurationError(`Preset file "${this.displayPath(preset.filePath)}": ${message}`, {
        filePath: preset.filePath,
      });
    }
  }

  private async loadTaskFiles(filesByName: Map<string, string>): Promise<void> {

    for (const directory of this.tasksDirectories) {
      for (const entry of await this.readTaskDirectory(directory)) {
        if (!entry.isFile() || !entry.name.endsWith('.ts') || entry.name === 'index.ts') {
          continue;
        }

        const taskName = entry.name.replace(/\.ts$/, '');
        const filePath = path.join(directory, entry.name);
        const seen = filesByName.get(taskName);
        if (seen !== undefined) {
          throw new WaldeConfigurationError(
            `Two task files name the task "${taskName}": ${this.displayPath(seen)} and ${this.displayPath(filePath)}. A task name is the name of its file and belongs to one file.`,
            { files: [seen, filePath], name: taskName },
          );
        }
        filesByName.set(taskName, filePath);
        this.refuseReservedTaskName(taskName, filePath);

        const loadedModule: Record<string, unknown> = await import(pathToFileURL(filePath).href);
        const taskConstructor = this.pickTaskConstructor(loadedModule, taskName);
        if (taskConstructor === undefined) {
          console.log(`Local task: ${taskName} exports no task class and is not served (${this.displayPath(filePath)})`);
          continue;
        }

        if (isWaldeCallbackStepClass(taskConstructor)) {
          throw misplacedWaitingStep(filePath, { kind: 'callback', name: taskName });
        }
        if (isWaldeHumanStepClass(taskConstructor)) {
          throw misplacedWaitingStep(filePath, { kind: 'human', name: taskName });
        }
        this.projectTasks.push({ taskClass: taskConstructor, name: taskName });

        // A class that extends WaldeApi is an API whatever directory holds
        // it; any other class is read as its directory reads it.
        const extendsWaldeApi = Object.prototype.isPrototypeOf.call(WaldeApi.prototype, taskConstructor.prototype);
        const defaultTaskKind: TaskKind = extendsWaldeApi || taskSourceKindOfDirectory(directory) === 'apis' ? 'api' : 'task';
        if (defaultTaskKind === 'api') {
          const instance = new taskConstructor();
          this.servedTasks.set(taskName, {
            taskConstructor,
            taskName,
            defaultTaskKind,
            filePath,
            ...this.routeOf(instance, taskName, filePath),
            timeoutSeconds: this.timeoutSecondsOf(instance, filePath, taskName, ['http-api']),
          });
          continue;
        }

        if (!Object.prototype.isPrototypeOf.call(WaldeTask.prototype, taskConstructor.prototype)) {
          console.log(`Local task: ${taskName} has no trigger walde dev serves, so it is not mounted (${this.displayPath(filePath)})`);
          continue;
        }

        const instance = new taskConstructor();
        this.assertRawRequestAllowed(instance, defaultTaskKind, PUBLIC_CLOUD_API_AUTH_RULE, filePath);
        const triggers = this.localTriggersOf(instance, taskName, filePath);
        if ((instance as { triggers?: readonly unknown[] }).triggers?.length === 0) {
          this.filesWithoutTrigger.set(taskName, filePath);
        }
        const timeoutSeconds = this.timeoutSecondsOf(instance, filePath, taskName, triggers.map((trigger) => trigger.kind));
        if (triggers.length === 0 && this.runsInContainer(taskName)) {
          const label = this.runtimesByTaskName.get(taskName)?.kind === 'job' ? 'job' : 'task';
          console.log(`Local ${label}: ${taskName} has no trigger and runs only as a step of a workflow, so it is not mounted (${this.displayPath(filePath)})`);
          continue;
        }
        if (triggers.length === 0) {
          console.log(`Local task: ${taskName} declares no trigger walde dev delivers, so it is not mounted (${this.displayPath(filePath)})`);
          continue;
        }
        this.localTriggerTasks.set(taskName, { taskConstructor, taskName, filePath, triggers, timeoutSeconds });
      }
    }

    for (const localTask of [...this.localTriggerTasks.values()].sort((left, right) => left.taskName.localeCompare(right.taskName))) {
      for (const trigger of localTask.triggers) {
        console.log(`Local trigger: ${localTask.taskName}/${trigger.id}  ${trigger.kind}  ${trigger.description}  (${triggerDeliveryHint(localTask, trigger)})`);
      }
    }
    if (this.localTriggerTasks.size > 0) {
      console.log('Local triggers do not run by themselves; walde task run delivers through this server.');
    }
    if ([...this.localTriggerTasks.values()].some((localTask) => localTask.triggers.some((trigger) => trigger.kind === 'event'))) {
      console.log('Local events: this.context.cloud.events().emit(...) and walde event emit deliver to the subscribed tasks of this process.');
    }
  }

  /** The timeout of a task's runtime, read by the push's rules and refused with the push's message; the runtime is kept for the grouping. */
  private timeoutSecondsOf(instance: unknown, filePath: string, taskName: string, triggerKinds: readonly string[]): number {
    const runtime = readTaskRuntime({ instance, filePath: this.displayPath(filePath), triggerKinds });
    this.runtimesByTaskName.set(taskName, runtime);
    if (runtime.kind === 'container-pool') {
      this.poolTasks.push({ name: taskName, filePath, instance: instance as object });
    }
    return runtime.timeoutSeconds;
  }

  /**
   * Groups the tasks of the shared runtimes as the push does, with its
   * refusals, and says which tasks one Lambda will run. The local server
   * runs each task through its own runtime whatever the grouping.
   */
  private announceSharedLambdas(tasks: readonly { name: string; instance: unknown; permissions: readonly WaldePermissionEntry[] }[]): void {
    const planned = planSharedLambdas({
      tasks: tasks.flatMap(({ name, instance, permissions }) => {
        const runtime = this.runtimesByTaskName.get(name);
        return runtime === undefined
          ? []
          : [{ name, permissions, environment: readApiEnvironmentDeclarations(instance as EnvironmentDeclarer), runtime }];
      }),
      names: cloudLambdaNamesOf(LOCAL_SITE_ID),
    });
    for (const lambda of planned) {
      const last = lambda.tasks[lambda.tasks.length - 1];
      const names = lambda.tasks.length === 1 ? last : `${lambda.tasks.slice(0, -1).join(', ')} and ${last}`;
      console.log(`Local runtime: ${lambda.name} (${lambda.kind}) puts ${names} in one Lambda once deployed`);
    }
  }

  /**
   * The triggers of a plain task the dev server can deliver: a schedule
   * trigger under its id, with the schedule's text, and an event trigger
   * under its id, with the event's name. The push's rules apply here too,
   * with its messages: two triggers of one task never share an id, an id
   * is well formed, a schedule carries the brand of the builder and a spec
   * the platform's rule accepts, and an event carries the brand of
   * `WaldeEvent.define` and a name that is well formed and open to tasks,
   * subscribed to by no sibling trigger of the task.
   */
  private localTriggersOf(instance: RuntimeTaskInstance, taskName: string, filePath: string): readonly LocalTrigger[] {
    const declared = (instance as { triggers?: unknown }).triggers;
    if (!Array.isArray(declared)) {
      return [];
    }
    const file = this.displayPath(filePath);
    const seenIds = new Set<string>();
    const eventNames = new Map<string, string>();
    const triggers: LocalTrigger[] = [];
    for (const entry of declared) {
      const trigger = entry as Record<PropertyKey, unknown>;
      const kind = trigger?.kind;
      if (trigger === null || typeof trigger !== 'object' || trigger[TRIGGER_BRAND] !== true || typeof kind !== 'string') {
        throw new WaldeConfigurationError(
          `The task file "${file}" declares a trigger that no WaldeTrigger factory created; declare triggers with the WaldeTrigger factories, as \`readonly triggers = [WaldeTrigger.httpApi()]\`.`,
          { file: filePath },
        );
      }
      if (kind !== 'schedule' && kind !== 'event') {
        continue;
      }
      const id = trigger.id;
      if (typeof id !== 'string' || !TRIGGER_ID_PATTERN.test(id)) {
        throw new WaldeConfigurationError(
          `The task file "${file}" declares ${kind === 'event' ? 'an' : 'a'} ${kind} trigger with an invalid id ${id === undefined ? 'nothing' : `"${String(id)}"`}; an id is 1 to 30 lowercase letters, digits or dashes that never start or end with a dash.`,
          { file: filePath, triggerKind: kind, triggerId: id },
        );
      }
      if (seenIds.has(id)) {
        throw new WaldeConfigurationError(
          `The task file "${file}" declares the trigger id "${id}" more than once; two triggers of one task never share an id.`,
          { file: filePath, triggerKind: kind, triggerId: id },
        );
      }
      seenIds.add(id);
      if (kind === 'event') {
        triggers.push(this.localEventTriggerOf(trigger, id, eventNames, file, filePath));
        continue;
      }
      const schedule = trigger.schedule as WaldeScheduleValue;
      if (schedule === null || typeof schedule !== 'object' || (schedule as unknown as Record<PropertyKey, unknown>)[SCHEDULE_BRAND] !== true) {
        throw new WaldeConfigurationError(
          `The task file "${file}" declares the trigger "${id}" without a schedule built by WaldeSchedule; declare it with WaldeTrigger.schedule("${id}", WaldeSchedule...)`,
          { file: filePath, triggerKind: 'schedule', triggerId: id },
        );
      }
      const validation = validateScheduleSpec(schedule.spec);
      if (!validation.ok) {
        throw new WaldeConfigurationError(
          `The task file "${file}" declares the trigger "${id}" whose "${validation.field}" ${validation.message}.`,
          { file: filePath, triggerKind: 'schedule', triggerId: id, field: validation.field },
        );
      }
      triggers.push({ id, kind: 'schedule', description: describeSchedule(validation.spec as WaldeScheduleSpec), schedule });
    }
    return triggers;
  }

  /** An event trigger of a local task: its definition carries the event brand, and its name breaks none of the push's rules. */
  private localEventTriggerOf(
    trigger: Record<PropertyKey, unknown>,
    id: string,
    eventNames: Map<string, string>,
    file: string,
    filePath: string,
  ): LocalTrigger {
    const definition = trigger.event as Record<PropertyKey, unknown> | null | undefined;
    if (definition === null || definition === undefined || typeof definition !== 'object' || definition[EVENT_BRAND] !== true) {
      throw new WaldeConfigurationError(
        `The task file "${file}" declares the trigger "${id}" without an event built by WaldeEvent; declare it with WaldeTrigger.event("${id}", WaldeEvent.define({...}))`,
        { file: filePath, triggerKind: 'event', triggerId: id },
      );
    }
    const name = definition.name;
    if (typeof name !== 'string' || !isSubscribableEventName(name)) {
      const reserved = typeof name === 'string' ? reservedOpPrefixOf(name) : undefined;
      throw new WaldeConfigurationError(
        reserved !== undefined
          ? `The task file "${file}" declares the trigger "${id}" with the reserved event name "${String(name)}"; the prefixes notification. and walde. belong to the platform.`
          : `The task file "${file}" declares the trigger "${id}" with an invalid event name ${name === undefined ? 'nothing' : `"${String(name)}"`}; an event name matches ${EVENT_NAME_PATTERN.source} and is at most ${EVENT_NAME_MAX_LENGTH} characters.`,
        { file: filePath, triggerKind: 'event', triggerId: id, eventName: name },
      );
    }
    const otherTrigger = eventNames.get(name);
    if (otherTrigger !== undefined) {
      throw new WaldeConfigurationError(
        `The task file "${file}" declares the trigger "${id}" with the event name "${name}", which the trigger "${otherTrigger}" of the same task already subscribes to; the runtime routes an event to a trigger by its name.`,
        { file: filePath, triggerKind: 'event', triggerId: id, eventName: name, otherTriggerId: otherTrigger },
      );
    }
    eventNames.set(name, id);
    return Object.freeze({ id, kind: 'event', description: name, eventName: name });
  }

  /**
   * Instantiate each loaded task once, read its declared permissions, and
   * cross-check them against the loaded stores using the exact rule set the
   * push runs. Any refusal throws `WaldeConfigurationError` before the server
   * starts listening.
   */
  private validateRoutePermissions(
    storeDefinitions: readonly StoreDefinition[],
    chartDefinitions: readonly ChartDefinition[] = [],
    ledgerDefinitions: readonly LedgerDefinition[] = [],
    filesDefinitions: readonly FilesDefinition[] = [],
    feedDefinitions: readonly FeedDefinition[] = [],
  ): void {
    const served = [...this.servedTasks.values()].map((servedTask) => ({ constructor: servedTask.taskConstructor, name: servedTask.taskName, filePath: servedTask.filePath }));
    const local = [...this.localTriggerTasks.values()].map((localTask) => ({ constructor: localTask.taskConstructor, name: localTask.taskName, filePath: localTask.filePath }));
    const apis = [...served, ...local].map((task) => {
      const instance = new task.constructor();
      const permissions = readApiPermissions(instance);
      return {
        name: task.name,
        file: this.displayPath(task.filePath),
        instance,
        permissions,
      };
    });
    const tools = this.tools.map(({ definition, filePath }) => ({
      name: definition.fileName,
      file: cloudSourcePathOf(filePath),
      permissions: definition.permissions,
    }));
    // What a feed's own `authorize` uses is granted and checked as a task's is.
    const feeds = feedDefinitions.map(({ name, feed }) => ({ name, file: feedFilePath(name), permissions: WaldeGrantSet.fromPermissions(feed.permissions, feed.constructor.name).entries() }));
    validateCloudPermissions(
      storeDefinitions,
      [...apis, ...tools, ...feeds],
      this.localUserPools.map((entry) => entry.definition),
      chartDefinitions,
      ledgerDefinitions,
      filesDefinitions,
      feedDefinitions,
    );
    this.announceSharedLambdas(apis);
  }

  /** The loaded user pools as a rule is read against them. */
  private authPoolEntries(): ReadApiAuthPoolEntry[] {
    return this.localUserPools.map((entry) => ({
      name: entry.definition.name,
      poolClass: entry.definition.poolClass,
      groups: entry.definition.groups,
      default: entry.isDefault,
    }));
  }

  /**
   * Computes and validates every route's `CloudApiAuthRule` using the exact
   * same `readApiAuth` function the push runs, and logs the auth summary when
   * the project declares user pools, then the APIs with a path of their own.
   */
  private validateAndSummarizeRouteAuth(): void {
    this.routeAuthRules.clear();
    const poolEntries = this.authPoolEntries();

    const summaryInputs: Array<{ readonly name: string; readonly auth: CloudApiAuthRule }> = [];
    for (const servedTask of this.servedTasks.values()) {
      const instance = new servedTask.taskConstructor();
      const rule = readApiAuth({
        apiInstance: instance,
        pools: poolEntries,
        filePath: this.displayPath(servedTask.filePath),
      });
      this.assertRawRequestAllowed(instance, servedTask.defaultTaskKind, rule, servedTask.filePath);
      this.routeAuthRules.set(servedTask.taskName, rule);
      summaryInputs.push({ name: servedTask.taskName, auth: rule });
    }

    const defaultPool = this.localUserPools.find((entry) => entry.isDefault)?.definition.name ?? '';
    if (defaultPool !== '') {
      const summary = buildCloudApiAuthSummary({ defaultPool, apis: summaryInputs });
      const rendered = renderAuthSummary(summary);
      if (rendered.length > 0) {
        for (const line of rendered.split('\n')) {
          console.log(line);
        }
      }
    }
    const customPaths = renderCloudApiCustomPaths([...this.servedTasks.values()]
      .filter((servedTask) => servedTask.hasCustomPath)
      .map((servedTask) => describeCustomPath({
        name: servedTask.taskName,
        path: servedTask.path,
        auth: (this.routeAuthRules.get(servedTask.taskName) ?? PUBLIC_CLOUD_API_AUTH_RULE).mode,
      })));
    for (const line of customPaths === '' ? [] : customPaths.split('\n')) {
      console.log(line);
    }
  }

  /** The push's refusals of `WaldeInput.rawRequest()`, before anything is served. */
  private assertRawRequestAllowed(instance: unknown, kind: TaskKind, auth: CloudApiAuthRule, filePath: string): void {
    const refusal = rawRequestRefusal({ instance, kind, auth, file: this.displayPath(filePath) });
    if (refusal !== null) {
      throw new WaldeConfigurationError(refusal, { file: filePath });
    }
  }

  /** The entries of one task directory; a missing directory holds none. */
  private async readTaskDirectory(directory: string): Promise<readonly Dirent[]> {
    try {
      return await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if ((error as { code?: unknown }).code === 'ENOENT') {
        return [];
      }
      throw error;
    }
  }

  /**
   * The class a task file exports: the one named after the file in
   * PascalCase, or — for a file of the legacy directory — the first export
   * that extends `WaldeApi`.
   */
  private pickTaskConstructor(module: Record<string, unknown>, taskName: string): TaskConstructor | undefined {
    const named = module[kebabToPascal(taskName)];
    if (typeof named === 'function') {
      return named as TaskConstructor;
    }

    for (const exportedValue of Object.values(module)) {
      if (typeof exportedValue !== 'function') {
        continue;
      }
      const prototype = (exportedValue as { prototype?: unknown }).prototype;
      if (prototype && Object.prototype.isPrototypeOf.call(WaldeApi.prototype, prototype)) {
        return exportedValue as TaskConstructor;
      }
    }

    return undefined;
  }

  /**
   * Route matching, method handling, and 404s live here; everything else is
   * delegated to the same `WaldeApiHandler` the deployed Lambda runs, so the
   * request-handling contract (raw-body parsing, schema validation, response
   * envelope and headers) has exactly one implementation. Duplicating those
   * rules here is what produced the #939 request-body drift: the dev server
   * and the Lambda runtime were parallel implementations of one contract and
   * they diverged. The dev server now synthesizes an API-Gateway-v2-shaped
   * event carrying the raw body string and maps the returned proxy result
   * (status, headers, JSON body) onto the HTTP response.
   */
  private async handleRequest(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const requestPath = request.url ?? '/';
    const pathname = requestPath.split('?')[0];
    const method = request.method ?? 'GET';

    if (pathname === USER_POOLS_MANIFEST_PATH && method === 'GET') {
      this.writeRawJsonResponse(response, 200, this.buildLocalUserPoolsManifest());
      this.logRequest(requestPath, 200);
      return;
    }

    if (this.localFeeds !== null && pathname === FEEDS_MANIFEST_PATH && method === 'GET') {
      this.writeRawJsonResponse(response, 200, this.localFeeds.manifest());
      this.logRequest(requestPath, 200);
      return;
    }

    if (this.localFeeds !== null && pathname.startsWith(LOCAL_FEEDS_ROUTE_PREFIX)) {
      this.logRequest(pathname, await this.localFeeds.handleRequest(request, async () => await this.readRawBody(request), response));
      return;
    }

    if (this.localAuthServer !== null && pathname.startsWith('/_walde/auth/')) {
      await this.localAuthServer.handleRequest(request, response);
      return;
    }

    if (pathname.startsWith(LOCAL_LINK_ROUTE_PREFIX) && method === 'GET') {
      await this.handleLinkPage(pathname.slice(LOCAL_LINK_ROUTE_PREFIX.length), response);
      return;
    }

    if (pathname.startsWith(LOCAL_FILES_ROUTE_PREFIX)) {
      await this.handleFilesRequest(request, requestPath, method, response);
      return;
    }

    if (pathname.startsWith(LOCAL_EVENTS_ROUTE_PREFIX)) {
      await this.handleEventRequest(pathname, method, request, response);
      return;
    }

    if (pathname === LOCAL_WHATSAPP_ROUTE && method === 'POST') {
      await this.handleWhatsAppRequest(request, response);
      return;
    }

    if (pathname.startsWith(LOCAL_TRIGGERS_ROUTE_PREFIX)) {
      await this.handleTriggerRequest(pathname, method, request, response);
      return;
    }

    if (this.workflowRoutes?.handles(pathname) === true) {
      await this.workflowRoutes.handle(request, response);
      return;
    }

    if (pathname.startsWith(LOCAL_TOOLS_ROUTE_PREFIX)) {
      await this.handleToolRequest(pathname, method, request, response);
      return;
    }

    // The whole path, as API Gateway matches a route: neither a trailing
    // slash, another letter case nor one more part reaches the API.
    const routeKey = pathname.startsWith(CLOUD_API_URL_PREFIX) ? pathname.slice(CLOUD_API_URL_PREFIX.length) : '';
    const servedTask = this.servedTasksByPath.get(routeKey);

    if (!servedTask) {
      this.writeJsonResponse(response, 404, {
        payload: {},
        metadata: { error: 'Not found' },
      });
      this.logRequest(requestPath, 404);
      return;
    }

    if (method !== 'GET' && method !== 'POST') {
      this.writeJsonResponse(response, 404, {
        payload: {},
        metadata: { error: 'Not found' },
      });
      this.logRequest(requestPath, 404);
      return;
    }

    try {
      const bodyBytes = method === 'POST' ? await this.readBodyBytes(request) : undefined;
      const headers = this.normalizeIncomingHeaders(request.headers);
      const proxyResult = await this.invokeSharedHandler(servedTask, {
        method,
        requestPath,
        routeKey,
        bodyBytes,
        headers,
      });
      this.writeProxyResult(response, proxyResult);
      this.logRequest(requestPath, proxyResult.statusCode);
    } catch (error) {
      // Only task construction or the wrapper itself can throw here — the
      // task runtime maps handler errors onto outcomes, and the HTTP adapter
      // maps outcomes onto envelopes. Construction failures surface as an
      // envelope too.
      const message = error instanceof Error ? error.message : 'Unexpected error';
      this.writeJsonResponse(response, 500, {
        payload: {},
        metadata: { error: message },
      });
      this.logRequest(requestPath, 500);
    }
  }

  private normalizeIncomingHeaders(headers: http.IncomingHttpHeaders): Record<string, string> {
    const normalized: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) {
      if (typeof value === 'string') {
        normalized[key.toLowerCase()] = value;
      } else if (Array.isArray(value)) {
        normalized[key.toLowerCase()] = value.join(', ');
      }
    }
    return normalized;
  }

  /**
   * The tools route, `POST /_walde/dev/tools/<tool>`: one run of a tool,
   * which `walde tool run` posts to with
   * `{ "input": <json>, "person": null | { "email", "name", "language" } }`.
   * It answers the outcome. The caller chooses the person, so the route
   * answers a local command alone and never sends a CORS header.
   */
  private async handleToolRequest(pathname: string, method: string, request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const answer = this.answerToCommand(pathname, response);
    if (!isLocalDevCaller(request)) {
      answer(403, { code: 'not-local', error: 'This route answers only to a Walde command on this machine.' });
      return;
    }
    const match = pathname.match(/^\/_walde\/dev\/tools\/([^/]+)$/);
    if (match === null || method !== 'POST') {
      answer(404, { code: 'not-found', error: 'Not found' });
      return;
    }
    try {
      const result = await this.localToolRunner.run(decodeURIComponent(match[1]), await this.readRawBody(request));
      answer(result.status, result.body);
    } catch (error) {
      answer(500, { error: error instanceof Error ? error.message : 'Unexpected error' });
    }
  }

  /**
   * The event route, `POST /_walde/dev/events/<name>`: one publication of
   * an application event, which `walde event emit` posts to. The body is
   * the payload of the event; the answer is the id of the publication and
   * one delivery per task of the workspace that subscribes to the name, in
   * task name order, each with the task, its trigger, the outcome document
   * of its run and, when a refusal was dead-lettered, the file it went to.
   * A body that is not a JSON object answers 400, and a name nothing
   * subscribes to answers 404, naming what the workspace subscribes to.
   */
  private async handleEventRequest(pathname: string, method: string, request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const match = pathname.match(/^\/_walde\/dev\/events\/([a-z0-9.-]+)$/);
    if (match === null || method !== 'POST') {
      this.writeJsonResponse(response, 404, { payload: {}, metadata: { error: 'Not found' } });
      this.logRequest(pathname, 404);
      return;
    }
    const [, eventName] = match;
    try {
      const answer = await this.dispatchLocalEvent(eventName, await this.readRawBody(request));
      if (answer.kind === 'refused') {
        this.writeFlatJsonResponse(response, answer.status, answer.refusal);
        this.logRequest(pathname, answer.status);
        return;
      }
      this.writeFlatJsonResponse(response, 200, answer.document);
      this.logRequest(pathname, 200);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unexpected error';
      this.writeFlatJsonResponse(response, 500, { error: message });
      this.logRequest(pathname, 500);
    }
  }

  /**
   * Publishes one event to the tasks of this process: the body, a JSON
   * object, is the payload of an envelope the event route publishes as
   * `cli`, and the local dispatcher delivers it as it delivers a handler's
   * publication, through each subscriber's own record and runtime.
   */
  private async dispatchLocalEvent(eventName: string, rawBody: string | undefined): Promise<EventRouteAnswer> {
    const subscribed = [...this.localTriggerTasks.values()]
      .filter((localTask) => localTask.triggers.some((trigger) => isEventTrigger(trigger) && trigger.eventName === eventName));
    const ofWorkflows = this.workflows.subscribedEvents;
    if (subscribed.length === 0 && !ofWorkflows.includes(eventName)) {
      const names = [...new Set([
        ...[...this.localTriggerTasks.values()].flatMap((localTask) => localTask.triggers.filter(isEventTrigger).map((trigger) => trigger.eventName)),
        ...ofWorkflows,
      ])].sort();
      return {
        kind: 'refused',
        status: 404,
        refusal: {
          code: 'unknown-event',
          error: `No task${ofWorkflows.length > 0 ? ' or workflow' : ''} subscribes to ${eventName}. ${names.length > 0 ? `Subscribed events: ${names.join(', ')}.` : 'This workspace subscribes to none.'}`,
        },
      };
    }
    let data: unknown;
    try {
      data = rawBody === undefined ? undefined : JSON.parse(rawBody);
    } catch {
      return { kind: 'refused', status: 400, refusal: { code: 'invalid-body', error: 'The body of an event publication must be JSON: the payload of the event.' } };
    }
    if (!isJsonObject(data)) {
      return { kind: 'refused', status: 400, refusal: { code: 'invalid-body', error: 'The body of an event publication must be a JSON object: the payload of the event.' } };
    }
    return { kind: 'delivered', document: await this.publishFromTerminal(eventName, data) };
  }

  /** Publishes an event as `cli`, and answers what each subscriber did. */
  private async publishFromTerminal(eventName: string, data: Record<string, unknown>): Promise<LocalEventDispatchDocument> {
    const now = new Date();
    const envelope = buildLocalApplicationEventEnvelope({ name: eventName, data, source: CLI_EVENT_SOURCE, now });
    if (this.eventDispatcher === null) {
      throw new Error('The dev server installed no local event dispatcher.');
    }
    const { delivered, started } = await this.eventDispatcher.publish({ envelope });
    return {
      eventId: envelope.id ?? '',
      ...(started.length === 0 ? {} : { started: started.map(({ workflow, caseReference }) => ({ workflow, caseReference })) }),
      delivered: delivered.map((delivery) => ({ task: delivery.task, triggerId: delivery.triggerId, outcome: delivery.outcome, ...(delivery.deadLetter !== undefined ? { deadLetter: delivery.deadLetter } : {}) })),
    };
  }

  /** Answers a command on this machine, without a CORS header. */
  private answerToCommand(pathname: string, response: http.ServerResponse): (statusCode: number, body: unknown) => void {
    return (statusCode, body) => {
      response.statusCode = statusCode;
      response.setHeader('Content-Type', 'application/json');
      response.setHeader('Cache-Control', 'no-store');
      response.end(JSON.stringify(body));
      this.logRequest(pathname, statusCode);
    };
  }

  /**
   * The page of a link code, `GET /_walde/link/<code>`, which stands for the
   * phone of a pool user. The first visit links an account. The log names the
   * route without the code, which is as good as the account until it is used.
   */
  private async handleLinkPage(code: string, response: http.ServerResponse): Promise<void> {
    try {
      const { status, html } = await new LocalLinkPage(this.linkedAccounts).open(code);
      response.statusCode = status;
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.setHeader('Cache-Control', 'no-store');
      response.end(html);
      this.logRequest(LOCAL_LINK_ROUTE_PREFIX, status);
    } catch (error) {
      this.writeJsonResponse(response, 500, { payload: {}, metadata: { error: error instanceof Error ? error.message : 'Unexpected error' } });
      this.logRequest(LOCAL_LINK_ROUTE_PREFIX, 500);
    }
  }

  /**
   * The WhatsApp route, which `walde whatsapp receive` posts to: a message of
   * a customer, as JSON, for the tasks and workflows that subscribe to
   * `WaldeWhatsApp.Message`. It answers what the event route does. The body
   * can hold a file and starts the code of the project, so only a command on
   * this machine may call it.
   */
  private async handleWhatsAppRequest(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const answer = this.answerToCommand(LOCAL_WHATSAPP_ROUTE, response);
    if (!isLocalDevCaller(request)) {
      answer(403, { code: 'not-local', error: 'This route answers only to a Walde command on this machine.' });
      return;
    }
    const hasReceiver = this.workflows.subscribedEvents.includes(WHATSAPP_MESSAGE_EVENT_NAME)
      || [...this.localTriggerTasks.values()].some(({ triggers }) => triggers.some(({ eventName }) => eventName === WHATSAPP_MESSAGE_EVENT_NAME));
    if (!hasReceiver) {
      answer(404, { code: 'no-receiver', error: 'no task receives WhatsApp messages.' });
      return;
    }
    try {
      const message = JSON.parse(await this.readRawBody(request) ?? '') as LocalWhatsAppMessage;
      const payload = this.whatsApp.receive(message);
      answer(200, await this.publishFromTerminal(WHATSAPP_MESSAGE_EVENT_NAME, { ...payload }));
    } catch (error) {
      const refused = error instanceof WaldeValidationError || error instanceof SyntaxError;
      answer(refused ? 400 : 500, { code: refused ? 'invalid-body' : 'failed', error: error instanceof Error ? error.message : 'Unexpected error' });
    }
  }

  /**
   * The trigger route, `POST /_walde/dev/triggers/<task>/<triggerId>`: the
   * delivery of one local trigger, which `walde task run` posts to. The
   * body, when given, replaces the input of the delivery: the schedule's
   * static input, or the payload of an event trigger, which needs one; the
   * answer is the outcome document of the run.
   */
  private async handleTriggerRequest(pathname: string, method: string, request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const match = pathname.match(/^\/_walde\/dev\/triggers\/([a-z0-9-]+)\/([a-z0-9-]+)$/);
    if (match === null || method !== 'POST') {
      this.writeJsonResponse(response, 404, { payload: {}, metadata: { error: 'Not found' } });
      this.logRequest(pathname, 404);
      return;
    }
    const [, taskName, triggerId] = match;
    try {
      const answer = await this.runLocalTrigger(taskName, triggerId, await this.readRawBody(request));
      if (answer.kind === 'refused') {
        this.writeFlatJsonResponse(response, answer.status, answer.refusal);
        this.logRequest(pathname, answer.status);
        return;
      }
      this.writeFlatJsonResponse(response, 200, answer.document);
      this.logRequest(pathname, 200);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unexpected error';
      this.writeFlatJsonResponse(response, 500, { error: message });
      this.logRequest(pathname, 500);
    }
  }

  /**
   * Runs one trigger the way a deployed queue would deliver it: the record
   * of the Task's schedule queue, or of its event queue for an event
   * trigger, goes through `createTaskHandler` over the production adapter
   * of the kind, so a refusal is dead-lettered to the trigger's file under
   * `dev/cloud/.walde/dead-letters/` and an outcome Lambda would retry is
   * reported instead. The outcome is captured on its way to the adapter's
   * completion, whatever that completion then does. A job and a task
   * of a container pool run the same way, in this process: the size, the disk
   * and the limits of their containers do not apply here.
   */
  private async runLocalTrigger(taskName: string, triggerId: string, rawBody: string | undefined): Promise<TriggerRouteAnswer> {
    const localTask = this.localTriggerTasks.get(taskName);
    if (localTask === undefined) {
      const names = [...this.localTriggerTasks.keys()].sort();
      return {
        kind: 'refused',
        status: 404,
        refusal: { code: 'unknown-task', error: `Task "${taskName}" declares no trigger walde dev delivers. ${names.length > 0 ? `Tasks with triggers here: ${names.join(', ')}.` : 'This workspace declares none.'}` },
      };
    }
    const trigger = localTask.triggers.find((candidate) => candidate.id === triggerId);
    if (trigger === undefined) {
      const ids = localTask.triggers.map((candidate) => candidate.id).sort();
      return {
        kind: 'refused',
        status: 404,
        refusal: { code: 'unknown-trigger', error: `Task "${taskName}" declares no trigger "${triggerId}". Its triggers: ${ids.length > 0 ? `${ids.join(', ')}.` : 'none.'}` },
      };
    }

    let data: unknown;
    if (trigger.kind === 'schedule') {
      data = trigger.schedule?.input;
    }
    if (rawBody !== undefined) {
      try {
        data = JSON.parse(rawBody);
      } catch {
        return { kind: 'refused', status: 400, refusal: { code: 'invalid-body', error: 'The body of a trigger delivery must be JSON.' } };
      }
    }
    if (trigger.kind === 'event' && !isJsonObject(data)) {
      // Without a body the refusal carries the message the CLI prints for a
      // run of an event trigger without a payload.
      const withoutPayload = rawBody === undefined;
      return {
        kind: 'refused',
        status: 400,
        refusal: {
          code: withoutPayload ? 'event-needs-data' : 'invalid-body',
          error: withoutPayload ? 'An event trigger needs --data with the event payload.' : 'The body of an event trigger delivery must be a JSON object: the payload of the event.',
        },
      };
    }

    const forwarder = new LocalFileDeadLetterForwarder(this.deadLetterRoot());
    let outcome: TaskExecutionOutcome<unknown> | undefined;
    const adapters = new DefaultInvocationAdapterRegistryFactory().create({ deadLetterForwarder: forwarder });
    const recorded = new InvocationAdapterRegistry<DefaultTriggerSource, unknown, unknown>(
      adapters.all().map((adapter) => (adapter.triggerKind === trigger.kind ? new OutcomeRecordingAdapter(adapter, (captured) => { outcome = captured; }) : adapter)),
    );

    // A fresh instance per delivery, as a cold Lambda start is per invocation.
    const taskInstance = withTaskTimeout(new localTask.taskConstructor(), { timeoutSeconds: localTask.timeoutSeconds });
    const handler = createTaskHandler(taskInstance, {
      taskName,
      defaultTaskKind: 'task',
      userPools: this.localUserPools.map((entry) => entry.definition.poolClass),
      adapters: recorded,
    });
    const now = new Date();
    const record = isEventTrigger(trigger)
      ? this.localEventRecordOf(taskName, trigger, data as Record<string, unknown>, now)
      : buildLocalScheduleTickRecord({ taskName, triggerId, data, now });
    try {
      await handler.handle(record, localTaskHost(localTask));
    } catch (error) {
      // The completion throws for an outcome Lambda would redeliver; the
      // outcome was captured before it did, and anything else is a fault.
      if (outcome === undefined) {
        throw error;
      }
    }
    if (outcome === undefined) {
      throw new Error(`The ${trigger.kind} adapter completed a delivery without an outcome.`);
    }

    const deadLetter = forwarder.lastWritten();
    const document: TriggerRunDocument = {
      task: taskName,
      triggerId,
      triggerKind: trigger.kind,
      outcome: triggerOutcomeDocumentOf(outcome),
      ...(deadLetter !== null ? { deadLetter: this.displayPath(deadLetter) } : {}),
    };
    console.log(`Local trigger run: ${taskName}/${triggerId} (${trigger.kind}): ${describeOutcome(document)}`);
    return { kind: 'run', document };
  }

  /**
   * The record of an event trigger's delivery: the publication of the
   * event, with the body of the request as its payload, as a record of the
   * Task's event queue. The run is the terminal's, so the publisher is
   * `cli`.
   */
  private localEventRecordOf(taskName: string, trigger: LocalEventTrigger, data: Record<string, unknown>, now: Date): unknown {
    const envelope = buildLocalApplicationEventEnvelope({ name: trigger.eventName, data, source: CLI_EVENT_SOURCE, now });
    return buildLocalEventDeliveryRecord({ taskName, envelope, now });
  }

  /** Where the dead letters of local runs go: `<cloud>/.walde/dead-letters`, beside the local stores and user pools. */
  private deadLetterRoot(): string {
    return path.join(path.dirname(this.params.environmentFile), '.walde', 'dead-letters');
  }

  private async invokeSharedHandler(
    servedTask: ServedTask,
    request: {
      method: string;
      requestPath: string;
      routeKey: string;
      bodyBytes: Buffer | undefined;
      headers: Record<string, string>;
    }
  ): Promise<LambdaProxyResult> {
    // A fresh instance per request, as a cold Lambda start is per invocation.
    // The deploy path is duck-typed: a handler class of the legacy directory
    // may extend nothing, and the runtime reads its members regardless.
    let timedOut = false;
    const taskInstance = withTaskTimeout(new servedTask.taskConstructor(), {
      timeoutSeconds: servedTask.timeoutSeconds,
      onTimeout: () => { timedOut = true; },
    });
    const handler = createTaskHandler(taskInstance, {
      taskName: servedTask.taskName,
      defaultTaskKind: servedTask.defaultTaskKind,
      userPools: this.localUserPools.map((entry) => entry.definition.poolClass),
      // Local only: the developer reads a failure's own message in the
      // response. A deployed Task answers `Internal error` and a request id.
      exposeErrorDetails: true,
    });
    // API Gateway HTTP API (v2) shape: `body` carries the raw (unparsed)
    // request-body string and `headers` carries lower-cased header names,
    // matching the Lambda runtime.
    const event = {
      ...(declaresRawRequest(taskInstance) ? this.rawRequestMembers(request) : {
        body: request.bodyBytes?.length === 0 ? undefined : request.bodyBytes?.toString('utf8'),
        headers: request.headers,
      }),
      rawPath: request.requestPath,
      routeKey: `${request.method} ${CLOUD_API_URL_PREFIX}${request.routeKey}`,
      requestContext: {
        requestId: `local-${randomUUID()}`,
        http: {
          method: request.method,
          path: request.requestPath,
        },
      },
    };
    const proxyResult = (await handler.handle(event, localTaskHost(servedTask))) as LambdaProxyResult;
    // The gateway in front of a deployed API answers a run Lambda stopped
    // with 504; the envelope stays the one of every other failure.
    return timedOut ? { ...proxyResult, statusCode: 504 } : proxyResult;
  }

  /**
   * The members of the event that differ for an API that takes the raw
   * request: the bytes as base64, which a string would destroy when they are
   * not UTF-8, the query string, and the headers without the cookies, which
   * API Gateway puts in a member of their own.
   */
  private rawRequestMembers(request: {
    readonly requestPath: string;
    readonly bodyBytes: Buffer | undefined;
    readonly headers: Record<string, string>;
  }): Record<string, unknown> {
    const { cookie: _cookie, ...headers } = request.headers;
    const queryStart = request.requestPath.indexOf('?');
    return {
      body: request.bodyBytes?.toString('base64'),
      isBase64Encoded: true,
      rawQueryString: queryStart === -1 ? '' : request.requestPath.slice(queryStart + 1),
      headers,
    };
  }

  private writeProxyResult(response: http.ServerResponse, proxyResult: LambdaProxyResult): void {
    response.statusCode = proxyResult.statusCode;
    for (const [headerName, headerValue] of Object.entries(proxyResult.headers ?? {})) {
      response.setHeader(headerName, headerValue);
    }
    response.end(proxyResult.body);
  }

  private async readRawBody(request: http.IncomingMessage): Promise<string | undefined> {
    return (await this.readBodyBytes(request))?.toString('utf8');
  }

  /** The bytes of a request's body; undefined when it has none. */
  private async readBodyBytes(request: http.IncomingMessage): Promise<Buffer | undefined> {
    const chunks: Uint8Array[] = [];

    await new Promise<void>((resolve, reject) => {
      request.on('data', (chunk: Uint8Array) => {
        chunks.push(chunk);
      });
      request.once('end', () => {
        resolve();
      });
      request.once('error', (error) => {
        reject(error);
      });
    });

    if (chunks.length === 0) {
      return undefined;
    }

    return Buffer.concat(chunks);
  }

  private writeJsonResponse(
    response: http.ServerResponse,
    statusCode: number,
    body: WaldeDevServerResponse
  ): void {
    response.setHeader('Cache-Control', 'no-store');
    this.writeRawJsonResponse(response, statusCode, body);
  }

  /** A flat JSON document, the trigger route's answer, which no cache may keep. */
  private writeFlatJsonResponse(
    response: http.ServerResponse,
    statusCode: number,
    body: unknown
  ): void {
    response.setHeader('Cache-Control', 'no-store');
    this.writeRawJsonResponse(response, statusCode, body);
  }

  private writeRawJsonResponse(
    response: http.ServerResponse,
    statusCode: number,
    body: unknown
  ): void {
    response.statusCode = statusCode;
    response.setHeader('Content-Type', 'application/json');
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    response.end(JSON.stringify(body));
  }

  private logRequest(pathname: string, statusCode: number): void {
    console.log(`${pathname} -> ${statusCode}`);
  }
}
