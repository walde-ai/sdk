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
import { PushCloudTasks } from '../cloud/push-cloud-tasks';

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
async function pushOf(tasks: readonly CloudTaskDescriptor[]): Promise<CloudDeployResult> {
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
    trigger: async (): Promise<TriggeredCloudApiDeploy> => ({ deployId: 'site-1-deploy-1' }),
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
  );
  const outcome = await push.execute({
    siteId: 'site-1',
    taskFiles: tasks.map((task) => ({ filePath: `/project/dev/cloud/src/tasks/${task.name}.ts`, sourceKind: 'tasks' as const })),
    storeFilePaths: [],
    userPoolFilePaths: [],
    storesDirectoryPath: '/project/dev/cloud/src/stores',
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
