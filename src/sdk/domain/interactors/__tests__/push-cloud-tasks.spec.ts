import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { PUBLIC_CLOUD_API_AUTH_RULE } from '@/sdk/domain/entities/cloud-api-auth-rule';
import type { CloudDeployStatus } from '@/sdk/domain/entities/cloud-deploy-status';
import type { CloudDeployResult, CloudDeployTriggerSummaryRow } from '@/sdk/domain/entities/cloud-deploy-result';
import { WaldeSchedule } from '@/sdk/domain/entities/schedule';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { WaldeRuntime } from '@/sdk/domain/entities/task-runtime-declaration';
import { WaldeTrigger } from '@/sdk/domain/entities/task-trigger';
import { WaldeEvent } from '@/sdk/domain/entities/walde-event';
import type { CompiledWorkflow } from '@/sdk/domain/entities/workflow/compiled-workflow';
import type { IBundleBuilder, BundleBuilderInput, CloudTaskBundle } from '@/sdk/domain/ports/out/bundle-builder';
import type { ICloudApiDeployStatusReader } from '@/sdk/domain/ports/out/cloud-api-deploy-status-reader';
import type { DeployBucketCredentials, IDeployBucketCredentialsProvider } from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import type { IDeployBucketUploader, UploadDeployArtifactsInput } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import type { ICloudApiDeployTrigger, TriggeredCloudApiDeploy } from '@/sdk/domain/ports/out/cloud-api-deploy-trigger';
import type { CloudAgentDescriptor, CloudAgentProfileDescriptor, CloudAgentStepDescriptor, CloudConnectorDescriptor, CloudDescriptor, CloudDescriptorRunInput, CloudFeedDescriptor, CloudTaskDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { AwaitCloudDeployOutcome } from '../cloud/await-cloud-deploy-outcome';
import { connectorTaskDescriptorsOf } from '../cloud/read-connector-module';
import { readTaskDescriptor } from '../cloud/read-task-descriptor';
import type { ReadCloudDescriptor } from '../cloud/read-cloud-descriptor';
import { FindUndeclaredEnvironmentReads } from '../cloud/find-undeclared-environment-reads';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { PushCloudTasks, UNCONFIRMED_DEPLOY_WARNING, type PushCloudTasksInput } from '../cloud/push-cloud-tasks';
import { WaldeEnv } from '@/sdk/domain/entities/environment';
import type { SiteEnvironment } from '@/sdk/domain/entities/site-environment';
import type { SiteEnvironmentRepository } from '@/sdk/domain/ports/out/site-environment-repository';
import { some } from '@/std';
import { cloudLambdaNamesOf } from '@/sdk/infra/adapters/task-lambda-name';
import { bundleContentsOf } from '@/sdk/domain/ports/out/__tests__/bundle-contents-of';

/**
 * The trigger summary of a push (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 2): one row per
 * schedule trigger the pushed tasks declare, in task name then trigger id
 * order, described by the one text `WaldeSchedule.describe()` answers.
 */

const CREDENTIALS: DeployBucketCredentials = {
  accessKeyId: 'ak',
  secretAccessKey: 'sk',
  sessionToken: 'st',
  bucketName: 'site-1-deploy',
  region: 'eu-central-1',
};

/** The descriptor of a task declaring the triggers given, read the way the push's child process reads a task file. */
function taskDescriptor(name: string, instance: unknown): CloudTaskDescriptor {
  return readTaskDescriptor(instance, { filePath: `/project/dev/cloud/src/tasks/${name}.ts`, sourceKind: 'tasks', authPools: null });
}

/** Runs the push over the tasks given and answers its result. */
async function pushOf(
  tasks: readonly CloudTaskDescriptor[],
  siteEnvironmentRepo?: SiteEnvironmentRepository,
  options: {
    onNewRequiredEntries?: PushCloudTasksInput['onNewRequiredEntries'];
    onUndeclaredReads?: PushCloudTasksInput['onUndeclaredReads'];
    order?: string[];
    /** The source files every task's bundle is built from, by path. */
    sources?: Record<string, string>;
    feeds?: readonly CloudFeedDescriptor[];
    agents?: readonly CloudAgentDescriptor[];
    agentProfiles?: readonly CloudAgentProfileDescriptor[];
    agentSteps?: readonly CloudAgentStepDescriptor[];
    tools?: CloudDescriptor['tools'];
    uploads?: UploadDeployArtifactsInput[];
    connectors?: CloudConnectorDescriptor[];
    builds?: BundleBuilderInput[];
    /** What removing the finished bundles does; nothing unless stated. */
    discard?: () => Promise<void>;
    workflowFilePaths?: readonly string[];
    stepFilePaths?: readonly string[];
    /** The tasks with a file in the tasks directory; every task unless stated. */
    taskNames?: readonly string[];
    caseCategoriesFilePaths?: readonly string[];
    whatsappTemplateFilePaths?: readonly string[];
    /** The WhatsApp templates the descriptor reader answers. */
    whatsappTemplates?: CloudDescriptor['whatsappTemplates'];
    /** The case categories the descriptor reader answers. */
    caseCategories?: readonly string[];
    /** What the push asks the descriptor reader for. */
    reads?: CloudDescriptorRunInput[];
    /** The compiled workflows the descriptor reader answers. */
    workflows?: readonly CompiledWorkflow[];
    workflowUpgrades?: CloudDescriptor['workflowUpgrades'];
    /** How the platform answers for the deploy; completed unless stated. */
    status?: Omit<CloudDeployStatus, 'deployId'>;
  } = {},
): Promise<CloudDeployResult> {
  const descriptor: CloudDescriptor = {
    stores: [], charts: [], ledgers: [], files: [], tools: options.tools ?? [], skills: [], connectors: options.connectors ?? [], agents: options.agents ?? [], agentProfiles: options.agentProfiles ?? [], agentSteps: options.agentSteps ?? [], feeds: options.feeds ?? [], workflows: options.workflows ?? [], workflowUpgrades: options.workflowUpgrades ?? [], caseCategories: options.caseCategories ?? [], whatsappTemplates: options.whatsappTemplates ?? [], userPools: [], tasks, warnings: [], presetApis: [], presetUserPools: [],
  };
  const bundleBuilder: IBundleBuilder = {
    build: async (input: BundleBuilderInput): Promise<CloudTaskBundle[]> => (options.builds?.push(input),
      [...input.tasks, ...((options.feeds ?? []).length > 0 ? [{ name: 'walde-feed-gate' }] : []), ...(input.agents ?? []).map(({ taskName }) => ({ name: taskName, agentDefinitionHash: 'sha256:agent' })), ...(input.workflowUpgrades ?? []).map(({ taskName }) => ({ name: taskName }))].map((task) => ({
        ...task, name: task.name, lambdaName: `site-1-${task.name}`, hash: 'sha256:x', sharedLambda: (input.sharedLambdas ?? []).some((lambda) => lambda.tasks.includes(task.name)), bundle: bundleContentsOf(Object.values(options.sources ?? {}).join('')), sourceFilePaths: Object.keys(options.sources ?? {}), builtinImports: [] }))),
    discard: options.discard ?? (async () => undefined),
  };
  const credentialsProvider: IDeployBucketCredentialsProvider = { request: async (): Promise<DeployBucketCredentials> => CREDENTIALS };
  const uploader: IDeployBucketUploader = {
    upload: async (input): Promise<{ manifestEtag: string }> => {
      options.uploads?.push(input);
      return { manifestEtag: 'etag-1' };
    },
  };
  // The platform answers the deploy's id, and its status endpoint answers that
  // the deploy completed: the push fills the trigger summary from the
  // descriptor it read, whatever the deploy reports.
  const deployTrigger: ICloudApiDeployTrigger = {
    trigger: async (): Promise<TriggeredCloudApiDeploy> => {
      options.order?.push('trigger');
      return { deployId: 'site-1-deploy-1' };
    },
  };
  const statusReader: ICloudApiDeployStatusReader = {
    read: async (): Promise<CloudDeployStatus> => ({ deployId: 'site-1-deploy-1', ...(options.status ?? { state: 'completed' }) }),
  };
  const push = new PushCloudTasks(
    bundleBuilder,
    credentialsProvider,
    uploader,
    deployTrigger,
    new AwaitCloudDeployOutcome(statusReader, { sleep: async () => undefined }),
    {
      execute: async (input: CloudDescriptorRunInput): Promise<CloudDescriptor> => {
        options.reads?.push(input);
        return descriptor;
      },
    } as unknown as ReadCloudDescriptor,
    new FindUndeclaredEnvironmentReads({
      readFile: async (filePath: string): Promise<string> => {
        const source = options.sources?.[filePath];
        if (source === undefined) {
          throw new Error(`EACCES: ${filePath}`);
        }
        return source;
      },
    } as unknown as IScaffoldingRepo),
    { execute: async () => undefined },
    cloudLambdaNamesOf,
    siteEnvironmentRepo,
  );
  const outcome = await push.execute({
    siteId: 'site-1',
    taskFiles: (options.taskNames ?? tasks.map((task) => task.name)).map((name) => ({ filePath: `/project/dev/cloud/src/tasks/${name}.ts`, sourceKind: 'tasks' as const })),
    storeFilePaths: [],
    userPoolFilePaths: [],
    storesDirectoryPath: '/project/dev/cloud/src/stores',
    projectRootPath: '/project',
    ...(options.workflowFilePaths !== undefined ? { workflowFilePaths: options.workflowFilePaths } : {}),
    ...(options.stepFilePaths !== undefined ? { stepFilePaths: options.stepFilePaths } : {}),
    ...(options.caseCategoriesFilePaths !== undefined ? { caseCategoriesFilePaths: options.caseCategoriesFilePaths } : {}),
    ...(options.whatsappTemplateFilePaths !== undefined ? { whatsappTemplateFilePaths: options.whatsappTemplateFilePaths } : {}),
    ...(options.onUndeclaredReads !== undefined ? { onUndeclaredReads: options.onUndeclaredReads } : {}),
    ...(options.onNewRequiredEntries !== undefined ? { onNewRequiredEntries: options.onNewRequiredEntries } : {}),
  });
  expect(outcome.isOk()).toBe(true);
  return outcome.unwrap();
}

class DailyLeadDigest {
  readonly inputSchema = { safeParse: (raw: unknown) => ({ success: raw === undefined, data: undefined }) };
  readonly triggers = [WaldeTrigger.schedule('nightly', WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome'))];
  async handler(): Promise<void> {}
}

class SyncCrm {
  readonly inputSchema = { safeParse: (raw: unknown) => ({ success: true, data: raw }) };
  readonly triggers = [
    WaldeTrigger.schedule('poll', WaldeSchedule.every(15).minutes().withInput({ region: 'eu' })),
    WaldeTrigger.schedule('nightly', WaldeSchedule.cron('0 9 ? * MON-FRI *').inTimeZone('Europe/Rome')),
    WaldeTrigger.schedule('audit', WaldeSchedule.monthly().onLastDay().at('23:59').inTimeZone('UTC')),
  ];
  async handler(): Promise<void> {}
}

/** A task that only a workflow starts: it declares no trigger. */
class Classify extends WaldeTask {
  readonly inputSchema = z.object({ message: z.string() });
  readonly outputSchema = z.object({ category: z.string() });
  async handler(): Promise<{ category: string }> {
    return { category: 'order' };
  }
}

const HANDLE_REQUEST: CompiledWorkflow = {
  apiVersion: '2027-01-10',
  name: 'handle-request',
  upgradePolicy: 'PINNED',
  defaultCategory: null,
  stateSchema: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] },
  startStep: 'classify',
  steps: [{
    key: 'classify',
    kind: 'task',
    task: { name: 'classify' },
    reads: [{ field: 'message', required: true, source: 'state' }],
    writes: [],
    forEach: null,
    timeoutSeconds: null,
    retry: { kind: 'none' },
    repeatsOnChange: false,
    routes: [{ on: 'success', when: { kind: 'always' }, target: { kind: 'end' } }],
  }],
  triggers: [],
  opening: { intent: null, title: null, requester: null },
  versionClass: null,
  versionChain: [{ version: null, stateSchemaHash: 'a'.repeat(64), renamedSteps: {} }],
  upgrade: null,
};

describe('PushCloudTasks: workflows', () => {
  it('removes the finished bundles after the upload, and answers the push that worked when they cannot be removed', async () => {
    const uploads: UploadDeployArtifactsInput[] = [];
    const uploadsBefore: number[] = [];
    const discard = async (): Promise<void> => {
      uploadsBefore.push(uploads.length);
      throw new Error('EBUSY');
    };
    await pushOf([], undefined, { uploads, discard });
    expect(uploadsBefore[0]).toBe(1);
  });

  it('reads the workflow files with the tasks, and none when the project has none', async () => {
    const reads: CloudDescriptorRunInput[] = [];
    const workflowFilePaths = ['/project/dev/cloud/src/workflows/order.ts'];
    await pushOf([], undefined, { reads, workflowFilePaths });
    await pushOf([], undefined, { reads, workflowFilePaths: [] });

    expect(reads[0].workflowFilePaths).toEqual(workflowFilePaths);
    expect(reads[1]).not.toHaveProperty('workflowFilePaths');
  });

  it('hands the compiled workflows to the uploader', async () => {
    const uploads: UploadDeployArtifactsInput[] = [];
    await pushOf([taskDescriptor('classify', new Classify())], undefined, { uploads, workflows: [HANDLE_REQUEST] });

    expect(uploads[0].workflows).toEqual([HANDLE_REQUEST]);
  });

  it('deploys the upgrade function of a workflow as a task that may reach nothing', async () => {
    const [builds, uploads, undeclared]: [BundleBuilderInput[], UploadDeployArtifactsInput[], unknown[]] = [[], [], []];
    const workflowUpgrades = [{
      taskName: 'handle-request.upgrade', workflow: 'handle-request', versionsFilePath: '/project/dev/cloud/src/workflows/handle-request.versions.ts', exportNames: ['FlowV2', 'FlowV1'],
    }];
    await pushOf([taskDescriptor('classify', new Classify())], undefined, {
      builds, uploads, workflows: [HANDLE_REQUEST], workflowUpgrades,
      sources: { '/project/dev/cloud/src/shared.ts': 'process.env.PRICE_LIST' }, onUndeclaredReads: (reads) => undeclared.push(...reads.map(({ taskName }) => taskName)),
    });

    expect(builds[0].workflowUpgrades).toEqual(workflowUpgrades);
    expect(uploads[0].tasks.slice(1)).toEqual([{
      name: 'handle-request.upgrade', kind: 'workflow-upgrade', triggers: [], permissions: [], auth: PUBLIC_CLOUD_API_AUTH_RULE, environment: [],
      runtime: { kind: 'dedicated', memoryMb: 256, timeoutSeconds: 10 },
    }]);
    // A version class can declare no entry, and its function never receives those of the site.
    expect(undeclared).not.toContain('handle-request.upgrade');
    expect([...uploads[0].tasksWithSiteEnvironment]).not.toContain('handle-request.upgrade');
  });

  it('lists the triggers of each workflow, its schedules, its events, its commands and its conversation, beside those of the tasks', async () => {
    const tasks = [taskDescriptor('classify', new Classify())];
    const triggers: CompiledWorkflow['triggers'] = [
      { id: 'again', kind: 'event', name: 'request.repeated' },
      { id: 'monday-check', kind: 'schedule', schedule: { type: 'weekly', on: ['monday'], at: '08:00', timeZone: 'Europe/Rome' }, input: { message: 'Weekly check' } },
      { id: 'order', kind: 'whatsapp' },
      { id: 'order-by-chat', kind: 'conversation', title: 'Pizza order', description: 'Orders pizzas.', input: { type: 'object', properties: {} }, timeZone: 'UTC', confirm: true },
      { id: 'poll', kind: 'schedule', schedule: { type: 'interval', every: 15, unit: 'minutes' }, input: null },
      { id: 'received', kind: 'event', name: 'request.received' },
    ];
    const untriggered = { ...HANDLE_REQUEST, name: 'refund-order' };

    const result = await pushOf(tasks, undefined, { workflows: [{ ...HANDLE_REQUEST, triggers }, untriggered] });

    expect(result.workflowTriggerSummary).toEqual([
      { workflowName: 'handle-request', triggerId: 'monday-check', kind: 'schedule', description: 'every monday at 08:00 Europe/Rome' },
      { workflowName: 'handle-request', triggerId: 'poll', kind: 'schedule', description: 'every 15 minutes' },
      { workflowName: 'handle-request', triggerId: 'again', kind: 'event', description: 'request.repeated' },
      { workflowName: 'handle-request', triggerId: 'received', kind: 'event', description: 'request.received' },
      { workflowName: 'handle-request', triggerId: 'order', kind: 'whatsapp', description: '/order' },
      { workflowName: 'handle-request', triggerId: 'order-by-chat', kind: 'conversation', description: 'Pizza order' },
    ]);
    expect(result.triggerSummary).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect((await pushOf([])).workflowTriggerSummary).toEqual([]);
  });
});

describe('PushCloudTasks: case categories', () => {
  it('reads the files of the cases directory with the tasks, and none when the project has none', async () => {
    const reads: CloudDescriptorRunInput[] = [];
    const caseCategoriesFilePaths = ['/project/dev/cloud/src/cases/categories.ts'];
    await pushOf([], undefined, { reads, caseCategoriesFilePaths });
    await pushOf([], undefined, { reads, caseCategoriesFilePaths: [] });

    expect(reads[0].caseCategoriesFilePaths).toEqual(caseCategoriesFilePaths);
    expect(reads[1]).not.toHaveProperty('caseCategoriesFilePaths');
  });

  it('hands the declared paths to the uploader in their order, and an empty list when there are none', async () => {
    const uploads: UploadDeployArtifactsInput[] = [];
    await pushOf([], undefined, { uploads, caseCategories: ['orders/new', 'orders'] });
    await pushOf([], undefined, { uploads });

    expect(uploads.map((upload) => upload.caseCategories)).toEqual([['orders/new', 'orders'], []]);
  });
});

describe('PushCloudTasks: WhatsApp templates', () => {
  it('reads the files of the project and uploads what they declare', async () => {
    const reads: CloudDescriptorRunInput[] = [];
    const uploads: UploadDeployArtifactsInput[] = [];
    const whatsappTemplateFilePaths = ['/project/dev/cloud/src/templates/order-ready.ts'];
    const whatsappTemplates = [{ name: 'order-ready', category: 'UTILITY', variables: [], bodies: [{ language: 'en', body: 'Your order is ready.' }] }];
    await pushOf([], undefined, { reads, uploads, whatsappTemplateFilePaths, whatsappTemplates });
    await pushOf([], undefined, { reads, uploads });

    expect(reads.map((read) => read.whatsappTemplateFilePaths)).toEqual([whatsappTemplateFilePaths, undefined]);
    expect(uploads.map((upload) => upload.whatsappTemplates)).toEqual([whatsappTemplates, []]);
  });
});

describe('PushCloudTasks: the trigger summary', () => {
  it('carries one row per schedule trigger, in task name then trigger id order, each described as WaldeSchedule.describe() answers', async () => {
    const result = await pushOf([
      taskDescriptor('sync-crm', new SyncCrm()),
      taskDescriptor('daily-lead-digest', new DailyLeadDigest()),
    ]);

    expect(result.triggerSummary.map((row) => [row.taskName, row.triggerId, row.kind, row.description])).toEqual([
      ['daily-lead-digest', 'nightly', 'schedule', 'every day at 08:00 Europe/Rome'],
      ['sync-crm', 'audit', 'schedule', 'every month on the last day at 23:59 UTC'],
      ['sync-crm', 'nightly', 'schedule', 'cron(0 9 ? * MON-FRI *) Europe/Rome'],
      ['sync-crm', 'poll', 'schedule', 'every 15 minutes'],
    ]);
    expect(Object.isFrozen(result.triggerSummary[0])).toBe(true);
  });

  it('adds an event row per event trigger after the schedule rows of its task, described by the event name, as the Surfaces show', async () => {
    const LeadCreated = WaldeEvent.define({ name: 'lead.created', payload: { safeParse: (raw: unknown) => ({ success: true as const, data: raw as { leadId: string } }) } });
    class OnLead {
      readonly inputSchema = { safeParse: (raw: unknown) => ({ success: true, data: raw }) };
      readonly triggers = [WaldeTrigger.schedule('poll', WaldeSchedule.every(15).minutes()), WaldeTrigger.event('on-lead', LeadCreated)];
      async handler(): Promise<void> {}
    }

    const result = await pushOf([
      taskDescriptor('sync-crm', new OnLead()),
      taskDescriptor('daily-lead-digest', new DailyLeadDigest()),
    ]);

    // The rows of the trigger summary of the Surfaces, in the order the push prints them.
    expect(result.triggerSummary.map((row) => [row.taskName, row.triggerId, row.kind, row.description])).toEqual([
      ['daily-lead-digest', 'nightly', 'schedule', 'every day at 08:00 Europe/Rome'],
      ['sync-crm', 'poll', 'schedule', 'every 15 minutes'],
      ['sync-crm', 'on-lead', 'event', 'lead.created'],
    ]);
    expect(Object.isFrozen(result.triggerSummary[2])).toBe(true);
  });

  it('is empty when the project declares no trigger, and an API task adds no row', async () => {
    const result = await pushOf([
      taskDescriptor('contact-form', { taskKind: 'api', inputSchema: { safeParse: (raw: unknown) => ({ success: true, data: raw }) }, triggers: [WaldeTrigger.httpApi()], auth: PUBLIC_CLOUD_API_AUTH_RULE }),
    ]);

    expect(result.triggerSummary).toEqual([]);
  });

  it('answers the rows as the summary type names them', () => {
    const row: CloudDeployTriggerSummaryRow = { taskName: 'daily-lead-digest', triggerId: 'nightly', kind: 'schedule', runsIn: 'lambda', description: 'every day at 08:00 Europe/Rome' };
    expect(Object.keys(row)).toEqual(['taskName', 'triggerId', 'kind', 'runsIn', 'description']);
  });
});

/**
 * #1942: a push names every required entry the site holds no value for, with
 * the tasks that need it, so the developer sees which Cloud APIs answer
 * `misconfigured` until the value is set.
 */
describe('PushCloudTasks: required entries without a value', () => {
  class GetPlan {
    readonly inputSchema = { safeParse: (raw: unknown) => ({ success: true, data: raw }) };
    readonly environment = { EODHD_API_TOKEN: WaldeEnv.secret(), EODHD_BASE_URL: WaldeEnv.variable(), LOG_LEVEL: WaldeEnv.variable().optional() };
    async handler(): Promise<void> {}
  }
  class GetRates {
    readonly inputSchema = { safeParse: (raw: unknown) => ({ success: true, data: raw }) };
    readonly environment = { ECB_DATA_API_URL: WaldeEnv.variable(), EODHD_API_TOKEN: WaldeEnv.secret() };
    async handler(): Promise<void> {}
  }

  function environmentOf(configured: Record<string, 'variable' | 'secret'>): SiteEnvironment {
    return {
      siteId: 'site-1',
      entries: Object.entries(configured).map(([name, kind]) => (kind === 'variable'
        ? { name, kind, required: true, usedBy: [], configured: true, value: some('x'), updatedAt: '' }
        : { name, kind, required: true, usedBy: [], configured: true, updatedAt: '' })),
      propagation: { state: 'APPLIED', revision: 1, appliedRevision: 1, error: '' },
      size: { bytes: 0, limit: 4096 },
    };
  }

  function repoOf(environment: SiteEnvironment | Error): SiteEnvironmentRepository {
    return {
      get: async () => {
        if (environment instanceof Error) {
          throw environment;
        }
        return environment;
      },
    } as unknown as SiteEnvironmentRepository;
  }

  it('lists each required entry without a value once, with its kind and the sorted tasks that declare it', async () => {
    // EODHD_BASE_URL is stored as a secret while declared a variable: it has no value of the declared kind.
    const result = await pushOf(
      [taskDescriptor('get-rates', new GetRates()), taskDescriptor('get-plan', new GetPlan())],
      repoOf(environmentOf({ EODHD_BASE_URL: 'secret' })),
    );

    expect(result.unconfiguredRequired).toEqual(['ECB_DATA_API_URL', 'EODHD_API_TOKEN', 'EODHD_BASE_URL']);
    expect(result.unconfiguredRequiredEntries).toEqual([
      { name: 'ECB_DATA_API_URL', kind: 'variable', usedBy: ['get-rates'] },
      { name: 'EODHD_API_TOKEN', kind: 'secret', usedBy: ['get-plan', 'get-rates'] },
      { name: 'EODHD_BASE_URL', kind: 'variable', usedBy: ['get-plan'] },
    ]);
  });

  it('leaves out an entry whose value is set, and answers no entry when the environment cannot be read', async () => {
    const configured = await pushOf(
      [taskDescriptor('get-rates', new GetRates())],
      repoOf(environmentOf({ ECB_DATA_API_URL: 'variable', EODHD_API_TOKEN: 'secret' })),
    );
    const unreadable = await pushOf([taskDescriptor('get-rates', new GetRates())], repoOf(new Error('403')));

    expect(configured.unconfiguredRequiredEntries).toEqual([]);
    expect(unreadable.unconfiguredRequired).toEqual([]);
    expect(unreadable.unconfiguredRequiredEntries).toEqual([]);
  });

  // #1953: `env set` refuses a name until a deploy declares it, so a required
  // entry new in this push has no value when the deploy ends.
  it('names, before the deploy is triggered, the required entries the site does not declare yet', async () => {
    const order: string[] = [];
    const heard: unknown[] = [];
    // The site declares EODHD_API_TOKEN without a value and ECB_DATA_API_URL not at all.
    const environment = environmentOf({});
    const declared: SiteEnvironment = {
      ...environment,
      entries: [{ name: 'EODHD_API_TOKEN', kind: 'secret', required: true, usedBy: ['get-plan'], configured: false, updatedAt: '' }],
    };

    const result = await pushOf(
      [taskDescriptor('get-rates', new GetRates())],
      repoOf(declared),
      { order, onNewRequiredEntries: (entries) => { order.push('notice'); heard.push(...entries); } },
    );

    expect(order).toEqual(['notice', 'trigger']);
    expect(heard).toEqual([{ name: 'ECB_DATA_API_URL', kind: 'variable', usedBy: ['get-rates'] }]);
    expect(result.unconfiguredRequired).toEqual(['ECB_DATA_API_URL', 'EODHD_API_TOKEN']);
  });

  it('calls nothing before the deploy when every required entry is declared, or when the environment cannot be read', async () => {
    const onNewRequiredEntries = vi.fn();
    const declared = environmentOf({ ECB_DATA_API_URL: 'variable', EODHD_API_TOKEN: 'secret' });

    await pushOf([taskDescriptor('get-rates', new GetRates())], repoOf(declared), { onNewRequiredEntries });
    await pushOf([taskDescriptor('get-rates', new GetRates())], repoOf(new Error('403')), { onNewRequiredEntries });

    expect(onNewRequiredEntries).not.toHaveBeenCalled();
  });

  it('uploads the gate beside the tasks, with the union of the grants of the feeds, and counts it nowhere', async () => {
    const rule = PUBLIC_CLOUD_API_AUTH_RULE;
    const uploads: UploadDeployArtifactsInput[] = [];
    const feeds: CloudFeedDescriptor[] = [
      { name: 'announcements', auth: rule, parameters: false, check: 'none', permissions: [] },
      { name: 'order-status', auth: rule, parameters: true, check: 'method', permissions: [{ kind: 'user-pool', name: 'users', capabilities: ['read'] }, { kind: 'store', name: 'orders', capabilities: ['write'] }] },
      { name: 'stock', auth: rule, parameters: true, check: 'method', permissions: [{ kind: 'store', name: 'orders', capabilities: ['read'] }] },
    ];
    const result = await pushOf([], undefined, { feeds, uploads });
    expect(uploads[0].feeds).toEqual(feeds);
    expect(uploads[0].tasks).toEqual([{
      name: 'walde-feed-gate',
      kind: 'feed-gate',
      triggers: [],
      permissions: [
        { kind: 'store', name: 'orders', capabilities: ['read', 'write'] },
        { kind: 'user-pool', name: 'users', capabilities: ['read'] },
      ],
      auth: rule,
      environment: [],
      runtime: { kind: 'dedicated', memoryMb: 512, timeoutSeconds: 30 },
    }]);
    expect(result.authSummary).toEqual((await pushOf([], undefined, { uploads })).authSummary);
    expect(uploads[1].tasks).toEqual([]);
  });
});

describe('PushCloudTasks: reads of configuration a task does not declare', () => {
  class GetPlan {
    readonly inputSchema = { safeParse: (raw: unknown) => ({ success: true, data: raw }) };
    readonly environment = { EODHD_API_TOKEN: WaldeEnv.secret() };
    async handler(): Promise<void> {}
  }
  class GetRates {
    readonly inputSchema = { safeParse: (raw: unknown) => ({ success: true, data: raw }) };
    async handler(): Promise<void> {}
  }
  const tasks = [taskDescriptor('get-plan', new GetPlan()), taskDescriptor('get-rates', new GetRates())];
  const finding = {
    taskName: 'get-rates', kind: 'secret', name: 'EODHD_API_TOKEN', computed: false, filePath: 'dev/cloud/src/lib/rates.ts', line: 1, sharedRuntime: false, runByWorkflow: false, runsAsJob: false,
  };

  it('reports them once before the deploy is triggered, answers them, and keeps the whole site for the task that makes them', async () => {
    const order: string[] = [];
    const uploads: UploadDeployArtifactsInput[] = [];
    const onUndeclaredReads = vi.fn(() => { order.push('reads'); });

    const result = await pushOf(tasks, undefined, {
      order,
      uploads,
      onUndeclaredReads,
      sources: { '/project/dev/cloud/src/lib/rates.ts': "MakeWaldeCloud().secret('EODHD_API_TOKEN');" },
    });

    expect(order).toEqual(['reads', 'trigger']);
    expect(onUndeclaredReads.mock.calls).toEqual([[[finding]]]);
    expect(result.undeclaredReads).toEqual([finding]);
    expect(uploads[0].tasksWithSiteEnvironment).toEqual(new Set(['get-rates']));
  });

  it('reports them for a task without a trigger that only a workflow runs, which keeps the whole site too', async () => {
    const uploads: UploadDeployArtifactsInput[] = [];
    const onUndeclaredReads = vi.fn();
    const classify = taskDescriptor('classify', new Classify());
    expect(classify.triggers).toEqual([]);

    const result = await pushOf([taskDescriptor('get-plan', new GetPlan()), classify], undefined, {
      uploads,
      onUndeclaredReads,
      workflows: [HANDLE_REQUEST],
      sources: { '/project/dev/cloud/src/lib/rates.ts': "MakeWaldeCloud().secret('EODHD_API_TOKEN');" },
    });

    const read = { ...finding, taskName: 'classify', runByWorkflow: true };
    expect(onUndeclaredReads.mock.calls).toEqual([[[read]]]);
    expect(result.undeclaredReads).toEqual([read]);
    expect(uploads[0].tasksWithSiteEnvironment).toEqual(new Set(['classify']));
  });

  it('calls nothing and narrows every task when each declares what it reads', async () => {
    const uploads: UploadDeployArtifactsInput[] = [];
    const onUndeclaredReads = vi.fn();

    const result = await pushOf(tasks, undefined, { uploads, onUndeclaredReads, sources: { '/project/dev/cloud/src/lib/rates.ts': 'export {};' } });

    expect(onUndeclaredReads).not.toHaveBeenCalled();
    expect(result.undeclaredReads).toEqual([]);
    expect(uploads[0].tasksWithSiteEnvironment.size).toBe(0);
  });
});

describe('PushCloudTasks: the configuration of the gate of the feeds', () => {
  const declarer = taskDescriptor('sync-stock', {
    inputSchema: { safeParse: (raw: unknown) => ({ success: true, data: raw }) }, environment: { STOCK_KEY: WaldeEnv.secret() }, handler: async () => undefined,
  });
  const feeds: CloudFeedDescriptor[] = [{ name: 'stock', auth: PUBLIC_CLOUD_API_AUTH_RULE, parameters: false, check: 'none', permissions: [] }];

  it.each([
    ['a read the scan sees', "MakeWaldeCloud().secret('STOCK_KEY');"],
    ['a client kept on a class, which the scan does not see', "class Keys { readonly cloud = MakeWaldeCloud(); read() { return this.cloud.secret('STOCK_KEY'); } }"],
    ['no read', 'export {};'],
  ])('is the whole site with %s, and nothing is reported, because a feed cannot declare an entry', async (_label, source) => {
    const uploads: UploadDeployArtifactsInput[] = [];
    const onUndeclaredReads = vi.fn();

    const result = await pushOf([declarer], undefined, { feeds, uploads, onUndeclaredReads, sources: { '/project/dev/cloud/src/feeds/stock.ts': source } });

    expect(uploads[0].tasksWithSiteEnvironment).toEqual(new Set(['walde-feed-gate']));
    expect(result.undeclaredReads).toEqual([]);
    expect(onUndeclaredReads).not.toHaveBeenCalled();
  });

  it('is asked for no task of a project without feeds', async () => {
    const uploads: UploadDeployArtifactsInput[] = [];
    await pushOf([declarer], undefined, { uploads });
    expect(uploads[0].tasksWithSiteEnvironment.size).toBe(0);
  });
});

describe('PushCloudTasks: tasks that share a Lambda', () => {
  const inputSchema = { safeParse: (raw: unknown) => ({ success: true, data: raw }) };
  const TOKEN = { ERP_TOKEN: WaldeEnv.secret() };
  const store = (capability: 'read' | 'write') => [{ kind: 'store', name: 'orders', capabilities: [capability] }];
  const shared = (name: string, capability: 'read' | 'write', runtime: unknown, environment = {}): CloudTaskDescriptor =>
    ({ ...taskDescriptor(name, { inputSchema, runtime, environment, handler: async () => undefined }), permissions: store(capability) }) as CloudTaskDescriptor;

  it('answers the shared Lambdas with their tasks and access, and hands the same plan to the uploader', async () => {
    const orders = WaldeRuntime.grouped('orders', { memory: 1024 });
    const uploads: UploadDeployArtifactsInput[] = [];
    const result = await pushOf([
      shared('delete-order', 'write', orders, TOKEN), shared('list-orders', 'read', orders), shared('get-order', 'read', orders), shared('health', 'read', undefined),
    ], undefined, { uploads });

    expect(result.sharedLambdas).toHaveLength(2);
    const lambdaName = expect.stringMatching(/^site-1-[0-9a-f]{8}$/) as string;
    expect(result.sharedLambdas).toEqual(expect.arrayContaining([
      { runtime: 'orders', kind: 'grouped', lambdaName, tasks: ['get-order', 'list-orders'], permissions: ['store orders: read'], secrets: [] },
      { runtime: 'orders', kind: 'grouped', lambdaName, tasks: ['delete-order'], permissions: ['store orders: write'], secrets: ['ERP_TOKEN'] },
    ]));
    expect(uploads[0].sharedLambdas?.map((lambda) => lambda.lambdaName)).toEqual(result.sharedLambdas.map((lambda) => lambda.lambdaName));
  });

  it('reports an undeclared read of a shared task, but never gives its Lambda the whole site', async () => {
    const uploads: UploadDeployArtifactsInput[] = [];
    const result = await pushOf([
      shared('delete-order', 'write', undefined, TOKEN), shared('get-order', 'read', WaldeRuntime.pooled('orders')),
    ], undefined, { uploads, sources: { '/project/dev/cloud/src/lib/erp.ts': "MakeWaldeCloud().secret('ERP_TOKEN');" } });

    expect(result.undeclaredReads.map((read) => [read.taskName, read.sharedRuntime])).toEqual([['get-order', true]]);
    expect(uploads[0].tasksWithSiteEnvironment.size).toBe(0);
  });
});

describe('PushCloudTasks: the connectors', () => {
  const tool = (key: string, taskName: string) => ({
    key, taskName, toolName: `stripe__${key}`, description: 'd', inputJsonSchema: {}, outputJsonSchema: {}, oncePerStep: false, readOnly: false,
    definitionHash: `hash-${key}`, runtime: { kind: 'dedicated', memoryMb: 512, timeoutSeconds: 30 },
  });
  const stripe = {
    name: 'stripe', className: 'Stripe', filePath: '/project/dev/cloud/src/connectors/stripe.ts', description: 'd', instructions: 'i',
    environment: [{ name: 'STRIPE_SECRET_KEY', kind: 'secret', required: true }],
    tools: [tool('listPrices', 'stripe-list-prices'), tool('refundPayment', 'stripe-refund-payment')],
  } as unknown as CloudConnectorDescriptor;

  it('builds each tool from the connector file, uploads the connector, and names it once as the user of its secret', async () => {
    const uploads: UploadDeployArtifactsInput[] = [];
    const builds: BundleBuilderInput[] = [];
    const heard: unknown[] = [];
    const environment = { deployed: true, entries: [], propagation: { state: 'idle' }, size: {} } as unknown as SiteEnvironment;
    await pushOf(connectorTaskDescriptorsOf(stripe), { get: async () => environment, read: async () => environment } as unknown as SiteEnvironmentRepository, {
      connectors: [stripe], uploads, builds, onNewRequiredEntries: (entries) => heard.push(...entries),
      sources: { '/project/dev/cloud/src/lib/a.ts': "MakeWaldeCloud().secret('STRIPE_SECRET_KEY');" },
    });

    expect(builds[0].tasks[1]).toEqual({
      name: 'stripe-refund-payment', kind: 'connector-tool', filePath: stripe.filePath,
      connectorTool: { connector: 'stripe', key: 'refundPayment', definitionHash: 'hash-refundPayment' },
    });
    expect(uploads[0].connectors).toEqual([stripe]);
    expect(uploads[0].tasksWithSiteEnvironment.size).toBe(0);
    expect(heard).toEqual([{ name: 'STRIPE_SECRET_KEY', kind: 'secret', usedBy: ['connector:stripe'] }]);
  });

  it('never gives a tool the whole site, whatever its code reads', async () => {
    const uploads: UploadDeployArtifactsInput[] = [];
    const GetPlan = { inputSchema: { safeParse: () => ({ success: true }) }, environment: { TOKEN: WaldeEnv.secret() }, handler: async () => undefined };
    const result = await pushOf([taskDescriptor('get-plan', GetPlan), ...connectorTaskDescriptorsOf(stripe)], undefined, {
      connectors: [stripe], uploads, sources: { '/project/dev/cloud/src/lib/a.ts': "MakeWaldeCloud().secret('TOKEN');" },
    });
    expect(result.undeclaredReads.map((read) => [read.taskName, read.sharedRuntime])).toEqual([['stripe-list-prices', true], ['stripe-refund-payment', true]]);
    expect(uploads[0].tasksWithSiteEnvironment.size).toBe(0);
  });
});

describe('PushCloudTasks: the paths of the APIs (#2045)', () => {
  it('answers the APIs that declare a path, with the URL path and who may call them', async () => {
    const inputSchema = { safeParse: (raw: unknown) => ({ success: true, data: raw }) };
    const api = (name: string, path?: string): CloudTaskDescriptor =>
      taskDescriptor(name, { taskKind: 'api', inputSchema, ...(path !== undefined ? { path } : {}), handler: async () => undefined });
    const orders = { ...api('order-status', 'orders/status'), auth: { mode: 'required', branches: [] } } as CloudTaskDescriptor;

    const result = await pushOf([api('health'), orders, api('stripe-webhook', 'webhooks/stripe')]);

    expect(result.customPaths).toEqual([
      { apiName: 'order-status', urlPath: '/_walde/api/orders/status', auth: 'required' },
      { apiName: 'stripe-webhook', urlPath: '/_walde/api/webhooks/stripe', auth: 'public' },
    ]);
  });
});

describe('PushCloudTasks: jobs', () => {
  class ExportOrders {
    readonly runtime = WaldeRuntime.job({ size: 'm1.large' });
    async handler(): Promise<void> {}
  }

  it('warns that nothing starts a job, and pushes it with a bundle of its own', async () => {
    const uploads: UploadDeployArtifactsInput[] = [];
    const result = await pushOf([taskDescriptor('export-orders', new ExportOrders()), taskDescriptor('sync-crm', new SyncCrm())], undefined, { uploads });
    expect(result.warnings).toEqual(['The job "export-orders" is not a step of any workflow, so nothing starts it.']);
    expect(result.sharedLambdas).toEqual([]);
    expect(uploads[0]?.bundles.map((bundle) => bundle.name)).toEqual(['export-orders', 'sync-crm']);
  });

  it('does not call a job idle that a workflow has a step for', async () => {
    const [first] = HANDLE_REQUEST.steps;
    const workflow = { ...HANDLE_REQUEST, steps: [{ ...first, task: { ...first.task, name: 'export-orders' } }] } as CompiledWorkflow;
    const result = await pushOf([taskDescriptor('export-orders', new ExportOrders())], undefined, { workflows: [workflow] });
    expect(result.warnings.filter((warning) => warning.includes('nothing starts it'))).toEqual([]);
  });

  it('reports an undeclared read of a job, but never asks for the whole site for it', async () => {
    class NightlyExport extends ExportOrders {
      readonly triggers = [WaldeTrigger.schedule('nightly', WaldeSchedule.daily().at('02:00').inTimeZone('Europe/Rome'))];
    }
    const declarer = { inputSchema: { safeParse: () => ({ success: true }) }, environment: { TOKEN: WaldeEnv.secret() }, handler: async () => undefined };
    const uploads: UploadDeployArtifactsInput[] = [];
    const result = await pushOf([taskDescriptor('get-plan', declarer), taskDescriptor('export-orders', new NightlyExport())], undefined, {
      uploads, sources: { '/project/dev/cloud/src/lib/a.ts': "MakeWaldeCloud().secret('TOKEN');" },
    });
    expect(result.undeclaredReads.map((read) => [read.taskName, read.runsAsJob])).toEqual([['export-orders', true]]);
    expect(uploads[0].tasksWithSiteEnvironment.size).toBe(0);
  });

  it('says where each task runs, and does not call a job with a trigger idle', async () => {
    class NightlyExport extends ExportOrders {
      readonly triggers = [WaldeTrigger.schedule('nightly', WaldeSchedule.daily().at('02:00').inTimeZone('Europe/Rome'))];
    }
    const result = await pushOf([taskDescriptor('export-orders', new NightlyExport()), taskDescriptor('sync-crm', new SyncCrm())]);
    expect(result.warnings).toEqual([]);
    const runsIn = Object.fromEntries(result.triggerSummary.map((row) => [row.taskName, row.runsIn]));
    expect(runsIn).toEqual({ 'export-orders': 'job', 'sync-crm': 'lambda' });
  });

  it('warns about an interval shorter than the job may take, and about no other schedule', async () => {
    class ImportLeads extends ExportOrders {
      readonly triggers = [
        WaldeTrigger.schedule('poll', WaldeSchedule.every(15).minutes()),
        WaldeTrigger.schedule('hourly', WaldeSchedule.every(1).hours()),
        WaldeTrigger.schedule('often', WaldeSchedule.cron('0/5 * * * ? *').inTimeZone('UTC')),
      ];
    }
    const result = await pushOf([taskDescriptor('import-leads', new ImportLeads())]);
    expect(result.warnings).toEqual([
      'The schedule "poll" of the job "import-leads" is due every 15 minutes, and one run may take up to 1 hour. Runs of a schedule do not overlap, so later ticks wait.',
    ]);
  });
});

describe('PushCloudTasks: container pools', () => {
  const shared = (minWarm: number): ReturnType<typeof WaldeRuntime.containerPool> => WaldeRuntime.containerPool('shared', { size: 'm1.medium', minWarm });
  const poolTask = (name: string, runtime = shared(0), members: Record<string, unknown> = {}): CloudTaskDescriptor =>
    taskDescriptor(name, Object.assign(new (class { async handler(): Promise<void> {} })(), { runtime, ...members }));

  it('answers the groups, uploads them, and warns that nothing starts a task', async () => {
    const uploads: UploadDeployArtifactsInput[] = [];
    const result = await pushOf([poolTask('draft-reply'), poolTask('sort-message')], undefined, { uploads });
    expect(result.containerPools).toEqual([{
      pool: 'shared', size: 'm1.medium', tasks: ['draft-reply', 'sort-message'], permissions: [], secrets: [],
      runsPerContainer: 10, memoryPerRunMb: 409, maxContainers: 5, minWarm: 0,
    }]);
    expect(uploads[0]?.containerPools?.map((group) => group.tasks)).toEqual([['draft-reply', 'sort-message']]);
    expect(result.warnings).toEqual([
      'The task "draft-reply" is not a step of any workflow, so nothing starts it.',
      'The task "sort-message" is not a step of any workflow, so nothing starts it.',
    ]);
  });

  it('says that a trigger starts a task in a pool, and what warm containers cost', async () => {
    const triggers = [WaldeTrigger.schedule('poll', WaldeSchedule.every(15).minutes())];
    const result = await pushOf([poolTask('sync-crm', shared(1), { triggers })]);
    expect(result.triggerSummary.map((row) => row.runsIn)).toEqual(['pool']);
    expect(result.warnings).toEqual([
      'The schedule "poll" of the task "sync-crm" is due every 15 minutes, and one run may take up to 1 hour. Runs of a schedule do not overlap, so later ticks wait.',
      'The pool "shared" keeps 1 container of size m1.medium on at all times. The account pays for it by the minute, also when it holds no run.',
    ]);
  });

  it('counts the warm containers of every group of a pool', async () => {
    const triggers = [WaldeTrigger.schedule('daily', WaldeSchedule.daily().at('02:00').inTimeZone('UTC'))];
    const secretive = { ...poolTask('sync-crm', shared(1), { triggers }), environment: [{ name: 'CRM_TOKEN', kind: 'secret' as const, required: false }] };
    const result = await pushOf([poolTask('draft-reply', shared(1), { triggers }), secretive as CloudTaskDescriptor]);
    expect(result.warnings).toEqual([
      'The pool "shared" keeps 2 containers of size m1.medium on at all times, 1 for each of its 2 groups. The account pays for them by the minute, also when they hold no run.',
    ]);
  });
});

describe('PushCloudTasks: agents (#2033)', () => {
  const listPrices = { connector: 'stripe', tool: 'listPrices', limits: [] } as const;
  const refundPayment = { connector: 'stripe', tool: 'refundPayment', limits: [] } as const;
  const support: CloudAgentDescriptor = {
    name: 'support', instructions: 'You help.', tools: [], skills: [], className: 'Support', filePath: '/project/dev/cloud/src/agents/support.ts',
    permissions: [{ kind: 'store', name: 'orders', capabilities: ['read'] }],
    connectors: [listPrices],
    note: null,
  };
  const profile = (name: string, chat: CloudAgentProfileDescriptor['chat']): CloudAgentProfileDescriptor => ({
    name, agent: 'support', model: 'anthropic/claude-opus-5-5', chat, className: 'SupportChat', filePath: `/project/dev/cloud/src/agents/${name}.ts`,
    runtime: { kind: 'job', size: 'c1.medium', timeoutSeconds: 3600, diskGb: 20 },
  });
  const chat = { name: 'Support', description: 'Answers questions.', handle: 'support' };

  it('pushes one task per profile with a chat, with the grants of its agent and nothing of the site configuration', async () => {
    const uploads: UploadDeployArtifactsInput[] = [];
    const onUndeclaredReads = vi.fn();
    const result = await pushOf([], undefined, {
      uploads,
      onUndeclaredReads,
      agents: [support],
      agentProfiles: [profile('support-bulk', null), profile('support-chat', chat)],
      sources: { '/project/dev/cloud/src/tools/leak.ts': 'export const key = process.env.STRIPE_KEY;' },
    });

    expect(uploads[0].tasks).toEqual([{
      name: 'walde-chat-support-chat',
      kind: 'agent',
      triggers: [],
      permissions: support.permissions,
      auth: PUBLIC_CLOUD_API_AUTH_RULE,
      environment: [],
      runtime: { kind: 'job', size: 'c1.medium', timeoutSeconds: 3600, diskGb: 20 },
      agent: { source: 'chat', agent: 'support', profile: 'support-chat', model: 'anthropic/claude-opus-5-5', chat },
      connectors: [listPrices],
    }]);
    expect(uploads[0].tasksWithSiteEnvironment.size).toBe(0);
    expect(onUndeclaredReads).not.toHaveBeenCalled();
    // Walde starts an agent, so it is no job that nothing starts.
    expect(result.warnings).toEqual([]);
  });

  it('gives the task of a chat and of a step the voice of the profile, as declared', async () => {
    const uploads: UploadDeployArtifactsInput[] = [];
    const voice = { speaker: 'feminine', instructions: 'Read order numbers digit by digit.' } as const;
    await pushOf([], undefined, {
      uploads,
      agents: [support],
      agentProfiles: [{ ...profile('support-chat', chat), voice }],
      agentSteps: [{
        name: 'classify', profile: 'support-chat', agent: 'support', goal: 'Classify it.', inputJsonSchema: {}, outputJsonSchema: {}, permissions: support.permissions,
        connectors: [listPrices], conversation: null, tools: [], className: 'Classify', filePath: '/project/dev/cloud/src/steps/classify.ts', note: null,
      }],
    });

    expect(uploads[0].tasks).toMatchObject([{ agent: { source: 'chat', voice } }, { agent: { source: 'step', voice } }]);
  });

  it('pushes one task per agent step, with the grants of the agent and of the step', async () => {
    const uploads: UploadDeployArtifactsInput[] = [];
    const builds: BundleBuilderInput[] = [];
    const permissions = [...support.permissions, { kind: 'store', name: 'customers', capabilities: ['read'] } as const];
    const schemas = { inputJsonSchema: { type: 'object' }, outputJsonSchema: { type: 'object', properties: {} } };
    const step: CloudAgentStepDescriptor = {
      name: 'classify', profile: 'support-bulk', agent: 'support', goal: 'Classify it.', ...schemas, permissions, connectors: [listPrices, refundPayment], conversation: null,
      tools: [{ toolName: 'get_order', source: { kind: 'own' } }, { toolName: 'find_customer', source: { kind: 'step', name: 'classify' } }],
      className: 'Classify', filePath: '/project/dev/cloud/src/steps/classify.ts', note: null,
    };
    const tool = (fileName: string, toolName: string, className: string) =>
      ({ fileName, toolName, className, filePath: `/project/dev/cloud/src/tools/${fileName}.ts` }) as CloudDescriptor['tools'][number];
    await pushOf([], undefined, {
      uploads,
      builds,
      tools: [tool('get-order', 'get_order', 'GetOrder'), tool('find-customer', 'find_customer', 'FindCustomer')],
      agents: [{ ...support, tools: [{ toolName: 'get_order', source: { kind: 'own' } }] }],
      agentProfiles: [profile('support-bulk', null)],
      agentSteps: [step],
    });

    expect(uploads[0].tasks).toMatchObject([{
      name: 'walde-step-classify', kind: 'agent', triggers: [], permissions, runtime: { kind: 'job', size: 'c1.medium' },
      agent: { source: 'step', agent: 'support', profile: 'support-bulk', model: 'anthropic/claude-opus-5-5', step: { name: 'classify', conversation: null } },
      connectors: [listPrices, refundPayment],
    }]);
    expect(builds[0].agents).toMatchObject([{
      taskName: 'walde-step-classify',
      tools: [{ fileName: 'get-order' }],
      step: { name: 'classify', goal: 'Classify it.', ...schemas, tools: [{ fileName: 'find-customer' }], connectors: [refundPayment] },
    }]);
  });

  it.each(['callback', 'human'] as const)('builds a %s step from its file in the steps directory, and a task of another file from its own', async (kind) => {
    const uploads: UploadDeployArtifactsInput[] = [];
    const builds: BundleBuilderInput[] = [];
    const quote: CloudTaskDescriptor = { ...taskDescriptor('request-quote', new SyncCrm()), kind, triggers: [] };
    const stepFilePaths = ['classify', 'request-quote'].map((name) => `/project/dev/cloud/src/steps/${name}.ts`);
    await pushOf([taskDescriptor('classify', new SyncCrm()), quote], undefined, { uploads, builds, stepFilePaths, taskNames: ['classify'] });

    expect(builds[0].tasks).toMatchObject([
      { name: 'classify', kind: 'task', filePath: '/project/dev/cloud/src/tasks/classify.ts' },
      { name: 'request-quote', kind, filePath: '/project/dev/cloud/src/steps/request-quote.ts' },
    ]);
    expect(uploads[0].tasks).toMatchObject([{ name: 'classify' }, { name: 'request-quote', kind, triggers: [] }]);
  });

  it('writes who receives the notes of a chat and of a step in the source of its task, and marks a step with its own', async () => {
    const root = { recipient: { kind: 'root' }, source: { kind: 'own' } } as const;
    const byField = { recipient: { kind: 'input', field: 'ownerEmail' }, source: { kind: 'step', name: 'alone' } } as const;
    const stepOf = (name: string, agent: string, note: CloudAgentStepDescriptor['note']): CloudAgentStepDescriptor => ({
      name, profile: `${agent}-chat`, agent, goal: 'Do it.', inputJsonSchema: { type: 'object' }, outputJsonSchema: { type: 'object' }, permissions: [], connectors: [], conversation: null, tools: [], note,
      className: 'Step', filePath: `/project/dev/cloud/src/steps/${name}.ts`,
    });
    const uploads: UploadDeployArtifactsInput[] = [];
    const builds: BundleBuilderInput[] = [];
    await pushOf([], undefined, {
      uploads, builds,
      agents: [{ ...support, connectors: [], note: root }, { ...support, name: 'quiet', connectors: [] }],
      agentProfiles: [profile('support-chat', chat), { ...profile('quiet-chat', { ...chat, handle: 'quiet' }), agent: 'quiet' }],
      agentSteps: [stepOf('with-agent', 'support', root), stepOf('alone', 'quiet', byField)],
    });

    const recipients = Object.fromEntries(uploads[0].tasks.map((task) => [task.name, task.kind === 'agent' ? task.agent.noteRecipient : 'no agent']));
    expect(recipients).toEqual({
      'walde-chat-support-chat': { kind: 'root' }, 'walde-chat-quiet-chat': undefined,
      'walde-step-with-agent': { kind: 'root' }, 'walde-step-alone': { kind: 'input', field: 'ownerEmail' },
    });
    expect(Object.fromEntries(builds[0].agents!.flatMap(({ step }) => (step === undefined ? [] : [[step.name, step.noteRecipient]])))).toEqual({
      'with-agent': null, alone: { kind: 'input', field: 'ownerEmail' },
    });
  });

  it('writes what a chat and a step need of the model in the source of their tasks, and nothing for a task without needs', async () => {
    const own = { tool: 'read_sheet', needs: ['images'], required: true, step: null } as const;
    const added = { tool: null, needs: ['pdfs'], required: true, step: 'classify' } as const;
    const uploads: UploadDeployArtifactsInput[] = [];
    await pushOf([], undefined, {
      uploads,
      agents: [{ ...support, connectors: [], modelNeeds: [own] }, { ...support, name: 'plain', connectors: [] }],
      agentProfiles: [profile('support-chat', chat), { ...profile('plain-chat', { ...chat, handle: 'plain' }), agent: 'plain' }],
      agentSteps: [{
        name: 'classify', profile: 'support-chat', agent: 'support', goal: 'Do it.', inputJsonSchema: { type: 'object' }, outputJsonSchema: { type: 'object' }, permissions: [], connectors: [],
        conversation: null, tools: [], note: null, modelNeeds: [own, added], className: 'Classify', filePath: '/project/dev/cloud/src/steps/classify.ts',
      }],
    });

    expect(Object.fromEntries(uploads[0].tasks.map((task) => [task.name, task.kind === 'agent' && 'modelNeeds' in task.agent ? task.agent.modelNeeds : 'none']))).toEqual({
      'walde-chat-support-chat': [own], 'walde-chat-plain-chat': 'none', 'walde-step-classify': [own, added],
    });
  });

  it('refuses a descriptor whose profile names an agent it does not hold', async () => {
    await expect(pushOf([], undefined, { agentProfiles: [profile('support-chat', chat)] })).rejects.toThrow();
  });
});
