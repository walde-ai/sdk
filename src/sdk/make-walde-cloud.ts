import { createHash, randomUUID } from 'crypto';
import { setTimeout as pause } from 'node:timers/promises';

import { SNSClient } from '@aws-sdk/client-sns';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { bindApiCallerReader } from '@/sdk/domain/entities/api-caller-slot';
import { bindWaldeHandlerCloudFactory } from '@/sdk/domain/entities/grant/handler-cloud-binding';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { IApiCallerContext } from '@/sdk/domain/ports/out/api-caller-context';
import {
  getActiveConfigurationSource,
  setActiveConfigurationSource,
  type IConfigurationSource,
} from '@/sdk/domain/ports/out/configuration-source';
import { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';
import type { IWaldeHandlerCloud } from '@/sdk/domain/ports/out/handler-cloud-factory';
import type { IUserPoolConfigSource } from '@/sdk/domain/ports/out/user-pool-config-source';
import type { IUserPoolKeySource } from '@/sdk/domain/ports/out/user-pool-key-source';
import { getActiveTaskContextProvider } from '@/sdk/domain/ports/out/task-context-provider';
import { EXTERNAL_EVENT_SOURCE } from '@/sdk/domain/entities/walde-cloud-event';
import {
  IWaldeCloudConfigSource,
  WaldeCloudLoadedConfig,
} from '@/sdk/domain/ports/out/walde-cloud-config-source';
import type { IStoreEngineFactory } from '@/sdk/domain/ports/out/store-engine';
import type { IUserPoolAdminEngineFactory } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import { CognitoJwksKeySource } from '@/sdk/infra/adapters/auth/cognito-jwks-key-source';
import { EnvUserPoolConfigSource } from '@/sdk/infra/adapters/auth/env-user-pool-config-source';
import { NodeApiCallerContext } from '@/sdk/infra/adapters/auth/node-api-caller-context';
import { ConsoleEventPublisher } from '@/sdk/infra/adapters/console-event-publisher';
import { EnvWaldeCloudConfigSource } from '@/sdk/infra/adapters/env-walde-cloud-config-source';
import { LambdaConfigurationSource } from '@/sdk/infra/adapters/lambda-configuration-source';
import { SnsEventPublisher } from '@/sdk/infra/adapters/sns-event-publisher';
import { DynamoDBStoreEngineFactory } from '@/sdk/infra/adapters/store/dynamodb-store-engine-factory';
import { CognitoUserPoolAdminEngineFactory } from '@/sdk/infra/adapters/user-pool/cognito-user-pool-admin-engine-factory';
import { EnvUserPoolDirectory } from '@/sdk/infra/adapters/user-pool/env-user-pool-directory';
import { LOCAL_NOTIFICATION_TOPIC_ARN } from '@/sdk/infra/dev/local-notification-relay';
import { WaldeCloudRelay } from '@/sdk/infra/futures/walde-cloud-future';
import type { WaldeCloudResolved } from '@/sdk/infra/futures/walde-cloud-future';
import { WaldeHandlerCloud } from '@/sdk/infra/futures/walde-handler-cloud';
import type { ITaskLogger, TaskSite } from '@/sdk/domain/entities/task-context';
import type { IFilesEngineFactory } from '@/sdk/domain/ports/out/files-engine';
import type { IFilesTargetSigner } from '@/sdk/domain/ports/out/files-target-signer';
import type { IFeedPublisherFactory } from '@/sdk/domain/ports/out/feed-publisher';
import { AppSyncFeedPublisherFactory } from '@/sdk/infra/adapters/feeds/appsync-feed-publisher-factory';
import { SigV4FeedRequestSigner, loadSigV4Modules } from '@/sdk/infra/adapters/feeds/feed-request-signer';
import { S3FilesEngineFactory, loadS3FilesClientModule } from '@/sdk/infra/adapters/files/s3-files-engine-factory';
import { S3FilesTargetSigner, loadS3PresignModule, loadS3PresignedPostModule } from '@/sdk/infra/adapters/files/s3-files-target-signer';
import { StsFilesSignerSessionProvider, loadStsFilesClientModule } from '@/sdk/infra/adapters/files/sts-files-signer-session-provider';
import type { ITaskCaseRepositoryFactory } from '@/sdk/domain/ports/out/task-case-repository';
import type { IStripeGatewayFactory } from '@/sdk/domain/ports/out/stripe-gateway';
import type { ISiteUserAccountsFactory } from '@/sdk/domain/ports/out/site-user-accounts';
import type { IRunUsageGatewayFactory } from '@/sdk/domain/ports/out/run-usage-gateway';
import type { IStaffNotificationGatewayFactory } from '@/sdk/domain/ports/out/staff-notification-gateway';
import type { IWhatsAppGatewayFactory } from '@/sdk/domain/ports/out/whatsapp-gateway';
import { DeployedSiteUserAccountsFactory } from '@/sdk/infra/adapters/task/deployed-site-user-accounts-factory';
import { DeployedRunUsageGatewayFactory } from '@/sdk/infra/adapters/task/deployed-run-usage-gateway-factory';
import { DeployedStaffNotificationGatewayFactory } from '@/sdk/infra/adapters/task/deployed-staff-notification-gateway-factory';
import { DeployedTaskAccess } from '@/sdk/infra/adapters/task/deployed-task-access';
import { DeployedStripeGatewayFactory } from '@/sdk/infra/adapters/task/deployed-stripe-gateway-factory';
import { DeployedTaskCaseRepositoryFactory } from '@/sdk/infra/adapters/task/deployed-task-case-repository-factory';
import { DeployedWhatsAppGatewayFactory } from '@/sdk/infra/adapters/task/deployed-whatsapp-gateway-factory';
import { TASK_CALL_LIMITS } from '@/sdk/infra/adapters/task/post-to-walde';
import { StsTaskIdentitySigner, loadTaskIdentityModules } from '@/sdk/infra/adapters/task/sts-task-identity-signer';
import { deployedTaskSite } from '@/sdk/infra/runtime/deployed-task-site';
import { JsonTaskLogger, taskLogSiteFromEnvironment } from '@/sdk/infra/runtime/json-task-logger';
import { runningCaseInvocation } from '@/sdk/infra/runtime/running-case-invocation';
import { runningStripeInvocation } from '@/sdk/infra/runtime/running-stripe-invocation';
import { runningSiteUserAccountsTask } from '@/sdk/infra/runtime/running-site-user-accounts-task';
import { runningRunUsageInvocation } from '@/sdk/infra/runtime/running-run-usage-invocation';
import { runningStaffNotificationInvocation } from '@/sdk/infra/runtime/running-staff-notification-invocation';
import { runningWhatsAppInvocation } from '@/sdk/infra/runtime/running-whatsapp-invocation';
import type { TaskSiteFactory } from '@/sdk/infra/runtime/task-runtime';

export interface WaldeCloudConfig {
  topicArn?: string;
  tenantId?: string;
  siteId?: string;
  publisher?: IEventPublisher;
}

export interface WaldeAuthSources {
  readonly configSource: IUserPoolConfigSource;
  readonly keySource: IUserPoolKeySource;
}

// Install the Lambda runtime configuration source as the default in Node.
setActiveConfigurationSource(new LambdaConfigurationSource());

// Bind the Node AsyncLocalStorage caller context so `this.user()` reads the
// running request's verified caller in Lambdas and under `walde dev`.
const defaultApiCallerContext = new NodeApiCallerContext();
bindApiCallerReader(() => defaultApiCallerContext.current());

export function getDefaultApiCallerContext(): IApiCallerContext {
  return defaultApiCallerContext;
}

function createDeployedAuthSources(): WaldeAuthSources {
  return {
    configSource: new EnvUserPoolConfigSource(() => process.env.WALDE_USER_POOLS),
    keySource: new CognitoJwksKeySource({
      fetchFn: (input, init) => globalThis.fetch(input, init),
      nowMs: () => Date.now(),
    }),
  };
}

let defaultAuthSources: WaldeAuthSources = createDeployedAuthSources();

/**
 * Composition seam for Cloud API runtime auth verification (`WALDE_USER_POOLS`
 * and Cognito JWKS in AWS Lambda; local pool identity and in-process signing
 * keys under `walde dev`). Package-internal.
 */
export function setDefaultWaldeAuthSources(sources: WaldeAuthSources): void {
  defaultAuthSources = sources;
}

export function getDefaultWaldeAuthSources(): WaldeAuthSources {
  return defaultAuthSources;
}

export function resetDefaultWaldeAuthSources(): void {
  defaultAuthSources = createDeployedAuthSources();
}

let defaultConfigSource: IWaldeCloudConfigSource = new EnvWaldeCloudConfigSource();

export function setDefaultWaldeCloudConfigSource(source: IWaldeCloudConfigSource): void {
  defaultConfigSource = source;
}

/**
 * Composition seam for the local event bus: the dev server installs the
 * dispatcher that delivers an application event to the subscribed tasks of
 * the process, before any task module loads. Package-internal: the SDK's
 * public entry points do not expose it.
 */
export { setLocalEventDispatcherSlot as setLocalEventDispatcher } from '@/sdk/infra/adapters/local-event-dispatcher-slot';

let defaultStoreEngineFactory: IStoreEngineFactory = new DynamoDBStoreEngineFactory();

export function setDefaultWaldeStoreEngineFactory(factory: IStoreEngineFactory): void {
  defaultStoreEngineFactory = factory;
}

function createDeployedUserPoolAdminEngineFactory(): IUserPoolAdminEngineFactory {
  return new CognitoUserPoolAdminEngineFactory({
    directory: new EnvUserPoolDirectory(() => process.env.WALDE_USER_POOLS),
  });
}

let defaultUserPoolAdminEngineFactory: IUserPoolAdminEngineFactory =
  createDeployedUserPoolAdminEngineFactory();

export function setDefaultWaldeUserPoolAdminEngineFactory(
  factory: IUserPoolAdminEngineFactory,
): void {
  defaultUserPoolAdminEngineFactory = factory;
}

export function resetDefaultWaldeUserPoolAdminEngineFactory(): void {
  defaultUserPoolAdminEngineFactory = createDeployedUserPoolAdminEngineFactory();
}

const readProcessEnvironment = (name: string): string | undefined => process.env[name];
const systemClock = (): Date => new Date();

function createDeployedFilesEngineFactory(): IFilesEngineFactory {
  return new S3FilesEngineFactory({
    readSiteId: (): string | undefined => process.env.WALDE_SITE_ID,
    loadClientModule: loadS3FilesClientModule,
    now: systemClock,
  });
}

function createDeployedFilesTargetSigner(): IFilesTargetSigner {
  return new S3FilesTargetSigner({
    sessions: new StsFilesSignerSessionProvider({
      readEnvironment: readProcessEnvironment,
      loadClientModule: loadStsFilesClientModule,
      now: systemClock,
    }),
    readEnvironment: readProcessEnvironment,
    loadPresignModule: loadS3PresignModule,
    loadPresignedPostModule: loadS3PresignedPostModule,
    now: systemClock,
  });
}

let defaultFilesEngineFactory: IFilesEngineFactory = createDeployedFilesEngineFactory();
let defaultFilesTargetSigner: IFilesTargetSigner = createDeployedFilesTargetSigner();

/**
 * Composition seam for the file store engine: the files bucket in a
 * deployed Lambda, the local folder under `walde dev`, which installs its
 * engine before any handler module loads. Package-internal.
 */
export function setDefaultWaldeFilesEngineFactory(factory: IFilesEngineFactory): void {
  defaultFilesEngineFactory = factory;
}

/**
 * Composition seam for the signer of download targets: the signer role's
 * session in a deployed Lambda, the dev server's own route under
 * `walde dev`. Package-internal.
 */
export function setDefaultWaldeFilesTargetSigner(signer: IFilesTargetSigner): void {
  defaultFilesTargetSigner = signer;
}

export function resetDefaultWaldeFilesEngineFactory(): void {
  defaultFilesEngineFactory = createDeployedFilesEngineFactory();
}

export function resetDefaultWaldeFilesTargetSigner(): void {
  defaultFilesTargetSigner = createDeployedFilesTargetSigner();
}

function createDeployedFeedPublisherFactory(): IFeedPublisherFactory {
  return new AppSyncFeedPublisherFactory({
    readEnvironment: readProcessEnvironment,
    signer: new SigV4FeedRequestSigner({ readEnvironment: readProcessEnvironment, loadModules: loadSigV4Modules }),
    fetch: (input, init) => globalThis.fetch(input, init),
    now: systemClock,
    random: () => Math.random(),
    sleep: (ms) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }),
  });
}

let defaultFeedPublisherFactory: IFeedPublisherFactory = createDeployedFeedPublisherFactory();

/**
 * Composition seam for what carries a feed's messages: the site's Event API
 * in a deployed Lambda, the broker of the process under `walde dev`, which
 * installs it before any handler module loads. Package-internal.
 */
export function setDefaultWaldeFeedPublisherFactory(factory: IFeedPublisherFactory): void {
  defaultFeedPublisherFactory = factory;
}

export function resetDefaultWaldeFeedPublisherFactory(): void {
  defaultFeedPublisherFactory = createDeployedFeedPublisherFactory();
}

/** What a deployed task calls the platform with. Its token is one for all of them, such as the cases and WhatsApp. */
function createDeployedTaskAccess(): DeployedTaskAccess {
  return new DeployedTaskAccess({
    readEnvironment: readProcessEnvironment,
    signer: new StsTaskIdentitySigner({ loadModules: loadTaskIdentityModules }),
    fetchImpl: async (input, init) => await globalThis.fetch(input, init),
    pause: async (ms, signal) => await pause(ms, undefined, { signal }),
    now: systemClock,
    limits: TASK_CALL_LIMITS,
  });
}

let deployedTaskAccess = createDeployedTaskAccess();

let defaultTaskCaseRepositoryFactory: ITaskCaseRepositoryFactory = new DeployedTaskCaseRepositoryFactory(deployedTaskAccess);

/**
 * Composition seam for the cases of the site: the case API in a deployed
 * task, and a refusal everywhere else until something is installed here.
 * The grants of a handler are checked in front of it. Package-internal.
 */
export function setDefaultWaldeTaskCaseRepositoryFactory(factory: ITaskCaseRepositoryFactory): void {
  defaultTaskCaseRepositoryFactory = factory;
}

export function resetDefaultWaldeTaskCaseRepositoryFactory(): void {
  deployedTaskAccess = createDeployedTaskAccess();
  defaultTaskCaseRepositoryFactory = new DeployedTaskCaseRepositoryFactory(deployedTaskAccess);
}

let defaultWaldeWhatsAppGatewayFactory: IWhatsAppGatewayFactory = new DeployedWhatsAppGatewayFactory(deployedTaskAccess);

/**
 * Composition seam for the WhatsApp numbers of the stage: the platform's
 * route in a deployed task, the lines of the terminal under `walde dev`, and
 * a refusal everywhere else. Package-internal.
 */
export function setDefaultWaldeWhatsAppGatewayFactory(factory: IWhatsAppGatewayFactory): void {
  defaultWaldeWhatsAppGatewayFactory = factory;
}

export function resetDefaultWaldeWhatsAppGatewayFactory(): void {
  deployedTaskAccess = createDeployedTaskAccess();
  defaultWaldeWhatsAppGatewayFactory = new DeployedWhatsAppGatewayFactory(deployedTaskAccess);
}

let defaultWaldeStripeGatewayFactory: IStripeGatewayFactory = new DeployedStripeGatewayFactory(deployedTaskAccess);

/**
 * Composition seam for the Stripe account of the stage: the platform's route
 * in a deployed task, and a refusal everywhere else until something is
 * installed here. Package-internal.
 */
export function setDefaultWaldeStripeGatewayFactory(factory: IStripeGatewayFactory): void {
  defaultWaldeStripeGatewayFactory = factory;
}

export function resetDefaultWaldeStripeGatewayFactory(): void {
  deployedTaskAccess = createDeployedTaskAccess();
  defaultWaldeStripeGatewayFactory = new DeployedStripeGatewayFactory(deployedTaskAccess);
}

/** The push writes the id into every deployed task. Without it nothing is deployed, and the gateway refuses the call. */
const readSiteIdOfTask = (): string => readProcessEnvironment('WALDE_SITE_ID') ?? '';

const readDeployedTaskSite: TaskSiteFactory = () => deployedTaskSite(readProcessEnvironment);

let defaultTaskSiteFactory: TaskSiteFactory = readDeployedTaskSite;

/**
 * Composition seam for `this.context.site`: the address in the environment of
 * a deployed task, and the address of Vite under `walde dev`. Package-internal.
 */
export function setDefaultWaldeTaskSiteFactory(factory: TaskSiteFactory): void {
  defaultTaskSiteFactory = factory;
}

export function resetDefaultWaldeTaskSiteFactory(): void {
  defaultTaskSiteFactory = readDeployedTaskSite;
}

/** The stage that a task reads as `this.context.site`. Package-internal. */
export function readTaskSite(): TaskSite {
  return defaultTaskSiteFactory();
}

let defaultStaffNotificationGatewayFactory: IStaffNotificationGatewayFactory = new DeployedStaffNotificationGatewayFactory(deployedTaskAccess);

/**
 * Composition seam for the way to Walde's staff: the platform's route in a
 * deployed task, the lines of the terminal under `walde dev`, and a refusal
 * everywhere else. Package-internal.
 */
export function setDefaultStaffNotificationGatewayFactory(factory: IStaffNotificationGatewayFactory): void {
  defaultStaffNotificationGatewayFactory = factory;
}

export function resetDefaultStaffNotificationGatewayFactory(): void {
  deployedTaskAccess = createDeployedTaskAccess();
  defaultStaffNotificationGatewayFactory = new DeployedStaffNotificationGatewayFactory(deployedTaskAccess);
}

let defaultSiteUserAccountsFactory: ISiteUserAccountsFactory = new DeployedSiteUserAccountsFactory(deployedTaskAccess);

/**
 * Composition seam for the linked accounts of the users of a pool: the
 * platform's route in a deployed task, the files of the local pool under
 * `walde dev`, and a refusal everywhere else. Package-internal.
 */
export function setDefaultSiteUserAccountsFactory(factory: ISiteUserAccountsFactory): void {
  defaultSiteUserAccountsFactory = factory;
}

export function resetDefaultSiteUserAccountsFactory(): void {
  deployedTaskAccess = createDeployedTaskAccess();
  defaultSiteUserAccountsFactory = new DeployedSiteUserAccountsFactory(deployedTaskAccess);
}

let defaultRunUsageGatewayFactory: IRunUsageGatewayFactory = new DeployedRunUsageGatewayFactory(deployedTaskAccess);

/**
 * Composition seam for the usage of runs: the platform's route in a deployed
 * task, no usage at all under `walde dev`, and a refusal everywhere else.
 * Package-internal.
 */
export function setDefaultRunUsageGatewayFactory(factory: IRunUsageGatewayFactory): void {
  defaultRunUsageGatewayFactory = factory;
}

export function resetDefaultRunUsageGatewayFactory(): void {
  deployedTaskAccess = createDeployedTaskAccess();
  defaultRunUsageGatewayFactory = new DeployedRunUsageGatewayFactory(deployedTaskAccess);
}

/**
 * The logger of the invocation in progress, which the file store signer
 * logs its session through and a feed its failed publications. A handler cloud used outside any invocation
 * (a script, a unit test) logs through a logger bound to its handler.
 */
function invocationLogger(grants: WaldeGrantSet): ITaskLogger {
  const active = getActiveTaskContextProvider().current();
  if (active !== undefined) {
    return active.logger;
  }
  return new JsonTaskLogger(
    { execution: { id: 'outside-invocation', taskName: grants.handlerName, taskKind: 'task' }, triggerKind: 'none' },
    undefined,
    taskLogSiteFromEnvironment(),
  );
}

// Bind the handler-cloud factory at module load so `this.cloud()` resolves
// through the active store, user-pool admin and file store engine factories
// in Lambdas and under `walde dev`.
bindWaldeHandlerCloudFactory({
  create: (grants: WaldeGrantSet, task?: string): IWaldeHandlerCloud =>
    new WaldeHandlerCloud({
      grants,
      storeEngineFactory: (): IStoreEngineFactory => defaultStoreEngineFactory,
      userPoolAdminEngineFactory: (): IUserPoolAdminEngineFactory => defaultUserPoolAdminEngineFactory,
      filesEngineFactory: (): IFilesEngineFactory => defaultFilesEngineFactory,
      filesTargetSigner: (): IFilesTargetSigner => defaultFilesTargetSigner,
      feedPublisherFactory: (): IFeedPublisherFactory => defaultFeedPublisherFactory,
      taskCaseRepositoryFactory: (): ITaskCaseRepositoryFactory => defaultTaskCaseRepositoryFactory,
      caseInvocation: () => runningCaseInvocation(task),
      whatsAppGatewayFactory: (): IWhatsAppGatewayFactory => defaultWaldeWhatsAppGatewayFactory,
      whatsAppInvocation: runningWhatsAppInvocation,
      stripeGatewayFactory: (): IStripeGatewayFactory => defaultWaldeStripeGatewayFactory,
      stripeInvocation: () => runningStripeInvocation(readSiteIdOfTask),
      staffNotificationGatewayFactory: (): IStaffNotificationGatewayFactory => defaultStaffNotificationGatewayFactory,
      staffNotificationInvocation: runningStaffNotificationInvocation,
      siteUserAccountsFactory: (): ISiteUserAccountsFactory => defaultSiteUserAccountsFactory,
      siteUserAccountsTask: runningSiteUserAccountsTask,
      runUsageGatewayFactory: (): IRunUsageGatewayFactory => defaultRunUsageGatewayFactory,
      runUsageInvocation: runningRunUsageInvocation,
      digestOf: (text) => createHash('sha256').update(text).digest('hex'),
      now: systemClock,
      newId: randomUUID,
      logger: (): ITaskLogger => invocationLogger(grants),
    }),
});

/**
 * Composition seam for the runtime configuration source (`this.env`,
 * `MakeWaldeCloud().variable`, `secret`, and `load`). The dev server calls
 * this with `LocalConfigurationSource` before any user handler module loads.
 * Package-internal: the SDK's public entry points do not expose it.
 */
export function setDefaultWaldeConfigurationSource(source: IConfigurationSource): void {
  setActiveConfigurationSource(source);
}

/**
 * What publishes an application event through `MakeWaldeCloud()`: the name
 * of the task whose execution is active, read from the bound context, or
 * `external` outside any execution. `walde dev` and `walde event emit` name
 * `cli` themselves, on the envelope they build for the local dispatcher.
 */
function activeEventSource(): string {
  const active = getActiveTaskContextProvider().current();
  if (active === undefined) {
    return EXTERNAL_EVENT_SOURCE;
  }
  return active.execution.taskName;
}

export function MakeWaldeCloud(config?: WaldeCloudConfig): WaldeCloudRelay {
  const publisherResolver = (): WaldeCloudResolved => {
    const loaded: WaldeCloudLoadedConfig = defaultConfigSource.load();
    const topicArn = config?.publisher ? '__injected-publisher__' : config?.topicArn ?? loaded.topicArn ?? '';
    const tenantId = config?.tenantId ?? loaded.tenantId ?? '';
    // The site of an application event is not a publish's to require: a
    // notification needs none, so a missing site is refused by the event
    // future alone.
    const siteId = config?.siteId ?? loaded.siteId ?? undefined;

    if (!topicArn || topicArn.trim() === '') {
      throw new WaldeConfigurationError(
        'WALDE_NOTIFICATION_TOPIC_ARN is not configured. MakeWaldeCloud requires a site notification topic ARN.',
        { hint: 'The deploy path injects WALDE_NOTIFICATION_TOPIC_ARN into every user Cloud Lambda.' },
      );
    }
    if (!tenantId || tenantId.trim() === '') {
      throw new WaldeConfigurationError(
        'WALDE_TENANT_ID is not configured. MakeWaldeCloud requires a tenant id.',
      );
    }

    const publisher: IEventPublisher = config?.publisher
      ? config.publisher
      : topicArn === LOCAL_NOTIFICATION_TOPIC_ARN
        ? new ConsoleEventPublisher()
        : new SnsEventPublisher(new SNSClient({}), topicArn);
    return { publisher, tenantId, siteId, source: activeEventSource() };
  };

  return new WaldeCloudRelay(
    publisherResolver,
    (): IConfigurationSource => getActiveConfigurationSource(),
  );
}
