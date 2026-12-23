import { describe, expect, it, vi } from 'vitest';

import { PUBLIC_CLOUD_API_AUTH_RULE } from '@/sdk/domain/entities/cloud-api-auth-rule';
import type { CloudDeployStatus } from '@/sdk/domain/entities/cloud-deploy-status';
import type { CloudDeployResult, CloudDeployTriggerSummaryRow } from '@/sdk/domain/entities/cloud-deploy-result';
import { WaldeSchedule } from '@/sdk/domain/entities/schedule';
import { WaldeTrigger } from '@/sdk/domain/entities/task-trigger';
import { WaldeEvent } from '@/sdk/domain/entities/walde-event';
import type { IBundleBuilder, BundleBuilderInput, CloudTaskBundle } from '@/sdk/domain/ports/out/bundle-builder';
import type { ICloudApiDeployStatusReader } from '@/sdk/domain/ports/out/cloud-api-deploy-status-reader';
import type { DeployBucketCredentials, IDeployBucketCredentialsProvider } from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import type { IDeployBucketUploader, UploadDeployArtifactsInput } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import type { ICloudApiDeployTrigger, TriggeredCloudApiDeploy } from '@/sdk/domain/ports/out/cloud-api-deploy-trigger';
import type { CloudDescriptor, CloudTaskDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { AwaitCloudDeployOutcome } from '../cloud/await-cloud-deploy-outcome';
import { readTaskDescriptor } from '../cloud/read-task-descriptor';
import type { ReadCloudDescriptor } from '../cloud/read-cloud-descriptor';
import { PushCloudTasks, type PushCloudTasksInput } from '../cloud/push-cloud-tasks';
import { WaldeEnv } from '@/sdk/domain/entities/environment';
import type { SiteEnvironment } from '@/sdk/domain/entities/site-environment';
import type { SiteEnvironmentRepository } from '@/sdk/domain/ports/out/site-environment-repository';
import { some } from '@/std';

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
  options: { onNewRequiredEntries?: PushCloudTasksInput['onNewRequiredEntries']; order?: string[] } = {},
): Promise<CloudDeployResult> {
  const descriptor: CloudDescriptor = { stores: [], userPools: [], tasks, warnings: [] };
  const bundleBuilder: IBundleBuilder = {
    build: async (input: BundleBuilderInput): Promise<CloudTaskBundle[]> =>
      input.tasks.map((task) => ({ name: task.name, lambdaName: `site-1-${task.name}`, hash: 'sha256:x', bundle: new Uint8Array([1]) })),
  };
  const credentialsProvider: IDeployBucketCredentialsProvider = { request: async (): Promise<DeployBucketCredentials> => CREDENTIALS };
  const uploader: IDeployBucketUploader = { upload: async (): Promise<{ manifestEtag: string }> => ({ manifestEtag: 'etag-1' }) };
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
    read: async (): Promise<CloudDeployStatus> => ({ deployId: 'site-1-deploy-1', state: 'completed' }),
  };
  const push = new PushCloudTasks(
    bundleBuilder,
    credentialsProvider,
    uploader,
    deployTrigger,
    new AwaitCloudDeployOutcome(statusReader, { sleep: async () => undefined }),
    { execute: async (): Promise<CloudDescriptor> => descriptor } as unknown as ReadCloudDescriptor,
    siteEnvironmentRepo,
  );
  const outcome = await push.execute({
    siteId: 'site-1',
    taskFiles: tasks.map((task) => ({ filePath: `/project/dev/cloud/src/tasks/${task.name}.ts`, sourceKind: 'tasks' as const })),
    storeFilePaths: [],
    userPoolFilePaths: [],
    storesDirectoryPath: '/project/dev/cloud/src/stores',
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
    const row: CloudDeployTriggerSummaryRow = { taskName: 'daily-lead-digest', triggerId: 'nightly', kind: 'schedule', description: 'every day at 08:00 Europe/Rome' };
    expect(Object.keys(row)).toEqual(['taskName', 'triggerId', 'kind', 'description']);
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
});
