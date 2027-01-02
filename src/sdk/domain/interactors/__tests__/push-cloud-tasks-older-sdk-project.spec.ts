import type { S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';

import type { WaldeError } from '@/sdk/domain/errors';
import type { CloudDescriptorRunOutput, RawCloudStoreDescriptor, RawCloudTaskDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { IDeployBucketCredentialsProvider } from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import type { DeployManifest } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { DeployBucketS3Uploader } from '@/sdk/infra/adapters/deploy-bucket-s3-uploader';
import { cloudLambdaNamesOf } from '@/sdk/infra/adapters/task-lambda-name';
import type { Result } from '@/std';
import type { CloudDeployResult } from '@/sdk/domain/entities/cloud-deploy-result';
import { bundleContentsOf } from '@/sdk/domain/ports/out/__tests__/bundle-contents-of';
import { AwaitCloudDeployOutcome } from '../cloud/await-cloud-deploy-outcome';
import { FindUndeclaredEnvironmentReads } from '../cloud/find-undeclared-environment-reads';
import { PushCloudTasks } from '../cloud/push-cloud-tasks';
import { ReadCloudDescriptor } from '../cloud/read-cloud-descriptor';

/** What `readTaskDescriptor` of the published 0.9.1 and 0.10.0 answers for an API and a scheduled task: no `runtime`. */
const TASKS_OF_0_10_0: RawCloudTaskDescriptor[] = [
  { name: 'contact-form', kind: 'api', triggers: [{ kind: 'http-api', routeName: 'contact-form' }], permissions: [], auth: { mode: 'public', branches: [] }, environment: [] },
  { name: 'daily-digest', kind: 'task', triggers: [{ kind: 'schedule', id: 'nightly', schedule: { type: 'daily', at: '08:00', timeZone: 'Europe/Rome' } }], permissions: [], auth: { mode: 'public', branches: [] }, environment: [] },
];

/** What `readStoreModule` of the published 0.6.0 answers: no `sortKey` and no `indexes`. */
const STORE_OF_0_6_0: RawCloudStoreDescriptor = {
  name: 'leads', partitionKey: 'email', terminationProtection: true, schema: { currentVersion: '', versionCount: 0, jsonSchema: {} }, exportComplete: true,
};

async function push(options: {
  output?: Partial<CloudDescriptorRunOutput>;
  runner?: () => Promise<CloudDescriptorRunOutput>;
  feedFilePaths?: string[];
  /** The source files of every bundle, by path. */
  sources?: Record<string, string>;
  credentials?: IDeployBucketCredentialsProvider['request'];
}): Promise<{ outcome: Result<CloudDeployResult, WaldeError>; manifest: DeployManifest | undefined; builtFeedFilePaths: readonly string[] | undefined }> {
  const sources = options.sources ?? {};
  let builtFeedFilePaths: readonly string[] | undefined;
  const uploads = new Map<string, unknown>();
  const s3 = {
    send: async (command: { input: { Key: string; Body: unknown } }) => {
      uploads.set(command.input.Key, command.input.Body);
      return { ETag: 'etag-1' };
    },
  } as unknown as S3Client;
  const output: CloudDescriptorRunOutput = {
    stores: [], userPools: [], tasks: TASKS_OF_0_10_0, taskFiles: {}, userPoolFiles: {}, failures: [], ...options.output,
  };
  const interactor = new PushCloudTasks(
    {
      build: async (input) => {
        builtFeedFilePaths = input.feedFilePaths;
        return input.tasks.map((task) => ({
          name: task.name, lambdaName: `site-1-${task.name}`, hash: 'sha256:x', sharedLambda: false, bundle: bundleContentsOf(Object.values(sources).join('')), sourceFilePaths: Object.keys(sources),
        }));
      },
      discard: async () => undefined,
    },
    { request: options.credentials ?? (async () => ({ accessKeyId: 'ak', secretAccessKey: 'sk', sessionToken: 'st', bucketName: 'site-1-deploy', region: 'eu-central-1', bundleEncodings: ['raw'] })) },
    new DeployBucketS3Uploader({ createS3Client: () => s3 }),
    { trigger: async () => ({ deployId: 'site-1-deploy-1' }) },
    new AwaitCloudDeployOutcome({ read: async () => ({ deployId: 'site-1-deploy-1', state: 'completed' }) }, { sleep: async () => undefined }),
    new ReadCloudDescriptor({ run: options.runner ?? (async () => output) }),
    new FindUndeclaredEnvironmentReads({ readFile: async (filePath: string) => sources[filePath] } as unknown as IScaffoldingRepo),
    { execute: async () => undefined },
    cloudLambdaNamesOf,
  );
  const outcome = await interactor.execute({
    siteId: 'site-1',
    taskFiles: output.tasks.map((task) => ({ filePath: `/project/dev/cloud/src/tasks/${task.name}.ts`, sourceKind: 'tasks' as const })),
    storeFilePaths: [],
    userPoolFilePaths: [],
    ...(options.feedFilePaths !== undefined ? { feedFilePaths: options.feedFilePaths } : {}),
    storesDirectoryPath: '/project/dev/cloud/src/stores',
    projectRootPath: '/project',
  });
  const manifest = uploads.get('deploy-manifest.json');
  return { outcome, builtFeedFilePaths, manifest: manifest === undefined ? undefined : JSON.parse(String(manifest)) as DeployManifest };
}

describe('PushCloudTasks: a project whose SDK is older than the push', () => {
  it('keeps the variable and the secret of a task that hands its client to a helper, which the scan cannot see', async () => {
    const sources = {
      '/project/dev/cloud/src/tasks/contact-form.ts': "import { MakeWaldeCloud } from '@walde.ai/sdk/node';\nimport { send } from '../lib/crm';\nexport class ContactForm { async handler() { await send(MakeWaldeCloud()); } }\n",
      '/project/dev/cloud/src/lib/crm.ts': "export const send = async (cloud: any) => fetch(cloud.variable('CRM_URL'), { headers: { key: cloud.secret('CRM_KEY') } });\n",
    };
    const declaring: RawCloudTaskDescriptor = {
      ...TASKS_OF_0_10_0[1],
      environment: [{ name: 'CRM_KEY', kind: 'secret', required: true }, { name: 'CRM_URL', kind: 'variable', required: true }],
    };
    const { outcome, manifest } = await push({ output: { tasks: [TASKS_OF_0_10_0[0], declaring] }, sources });

    expect(outcome.unwrap().undeclaredReads).toEqual([]);
    expect(manifest?.tasks.find((task) => task.name === 'contact-form')?.environmentDelivery).toBe('site');
  });

  it('builds no gate when the feeds directory was left unread', async () => {
    const { outcome, builtFeedFilePaths } = await push({ output: { unreadDirectories: ['feeds'] }, feedFilePaths: ['/project/dev/cloud/src/feeds/rss.ts'] });

    expect(builtFeedFilePaths).toEqual([]);
    expect(outcome.unwrap().warnings).toEqual([
      'dev/cloud/src/feeds was not read: the @walde.ai/sdk installed in dev/cloud does not support feeds. If this folder declares feeds, update the package and push again.',
    ]);
  });

  it('deploys a store without a sort key and indexes as one that has none', async () => {
    const { outcome, manifest } = await push({ output: { stores: [STORE_OF_0_6_0] } });

    expect(outcome.isErr() ? outcome.unwrapErr().message : 'ok').toBe('ok');
    expect(manifest?.stores).toEqual([
      { name: 'leads', partitionKey: 'email', sortKey: '', indexes: [], terminationProtection: true, schema: STORE_OF_0_6_0.schema },
    ]);
  });
});

describe('PushCloudTasks: the message of an unexpected failure', () => {
  it('names the cause while the push only read and compiled the project', async () => {
    const { outcome } = await push({ runner: async () => { throw new TypeError('Cannot read properties of undefined'); } });

    expect(outcome.unwrapErr().message).toBe('Cloud code push failed: Cannot read properties of undefined');
  });

  it('keeps the cause of a failure against the platform off the message', async () => {
    const cause = new Error('arn:aws:sts::123456789012:assumed-role/internal is not authorized');
    const { outcome } = await push({ credentials: async () => { throw cause; } });

    expect(outcome.unwrapErr().message).toBe('Cloud code push failed');
    expect(outcome.unwrapErr()).toMatchObject({ cause });
  });
});
