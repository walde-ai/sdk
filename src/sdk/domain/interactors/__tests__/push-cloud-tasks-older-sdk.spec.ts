import { describe, expect, it } from 'vitest';

import type { CloudTaskBundle, IBundleBuilder } from '@/sdk/domain/ports/out/bundle-builder';
import type { CloudDescriptorRunOutput, CloudTaskDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { DeployBucketCredentials } from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import type { DeployManifest } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import { DeployBucketS3Uploader } from '@/sdk/infra/adapters/deploy-bucket-s3-uploader';
import { cloudLambdaNamesOf } from '@/sdk/infra/adapters/task-lambda-name';
import { bundleContentsOf } from '@/sdk/domain/ports/out/__tests__/bundle-contents-of';
import { AwaitCloudDeployOutcome } from '../cloud/await-cloud-deploy-outcome';
import { FindUndeclaredEnvironmentReads } from '../cloud/find-undeclared-environment-reads';
import { PushCloudTasks } from '../cloud/push-cloud-tasks';
import { ReadCloudDescriptor } from '../cloud/read-cloud-descriptor';

/** The tasks as the published `@walde.ai/sdk` 0.10.0 reads them: it knows neither `runtime` nor the log of undeclared reads. */
const TASKS_OF_0_10_0 = [
  {
    name: 'contact-form', kind: 'api', triggers: [{ kind: 'http-api', routeName: 'contact-form' }], permissions: [],
    auth: { mode: 'public', branches: [] },
    environment: [{ name: 'GREETING', kind: 'variable', required: true }, { name: 'KEY', kind: 'secret', required: true }],
  },
  {
    name: 'nightly', kind: 'task', triggers: [{ kind: 'schedule', id: 'night', schedule: { type: 'interval', every: 1, unit: 'days' } }], permissions: [],
    auth: { mode: 'public', branches: [] }, environment: [],
  },
] as unknown as CloudTaskDescriptor[];

const DEFAULT_RUNTIME = { kind: 'dedicated', memoryMb: 512, timeoutSeconds: 30 } as const;

/** Pushes the tasks through the plan and the uploader and answers the manifest. */
async function manifestOf(tasks: readonly CloudTaskDescriptor[]): Promise<DeployManifest> {
  const output: CloudDescriptorRunOutput = {
    stores: [], userPools: [], tasks: [...tasks], failures: [], userPoolFiles: {},
    taskFiles: Object.fromEntries(tasks.map(({ name }) => [name, `/project/dev/cloud/src/tasks/${name}.ts`])),
  } as unknown as CloudDescriptorRunOutput;
  const builder: IBundleBuilder = {
    build: async (input): Promise<CloudTaskBundle[]> => input.tasks.map((task) => ({
      name: task.name, lambdaName: `site-1-${task.name}`, hash: 'sha256:x', bundle: bundleContentsOf(''), sharedLambda: false, sourceFilePaths: [],
    })),
    discard: async () => undefined,
  };
  const credentials: DeployBucketCredentials = {
    accessKeyId: 'ak', secretAccessKey: 'sk', sessionToken: 'st', bucketName: 'site-1-deploy', region: 'eu-central-1', bundleEncodings: ['raw'],
  };
  const objects = new Map<string, unknown>();
  const client = { send: async ({ input }: { input: { Key: string; Body: unknown } }): Promise<{ ETag: string }> => (objects.set(input.Key, input.Body), { ETag: 'etag' }) };
  const push = new PushCloudTasks(
    builder,
    { request: async () => credentials },
    new DeployBucketS3Uploader({ createS3Client: () => client } as never),
    { trigger: async () => ({ deployId: 'deploy-1' }) },
    new AwaitCloudDeployOutcome({ read: async () => ({ deployId: 'deploy-1', state: 'completed' }) }),
    new ReadCloudDescriptor({ run: async () => output }),
    new FindUndeclaredEnvironmentReads({ readFile: async () => '' } as never),
    { execute: async () => undefined },
    cloudLambdaNamesOf,
  );
  const result = await push.execute({
    siteId: 'site-1',
    taskFiles: tasks.map(({ name }) => ({ filePath: `/project/dev/cloud/src/tasks/${name}.ts`, sourceKind: 'tasks' as const })),
    storeFilePaths: [], userPoolFilePaths: [], storesDirectoryPath: '/project/dev/cloud/src/stores', projectRootPath: '/project',
  });
  result.unwrap();
  return JSON.parse(Buffer.from(objects.get('deploy-manifest.json') as Uint8Array).toString('utf8')) as DeployManifest;
}

describe('a push of a project whose own SDK is older', () => {
  it('runs each task in a Lambda of its own and keeps the site configuration it had', async () => {
    const manifest = await manifestOf(TASKS_OF_0_10_0);

    expect(manifest.runtimes).toEqual([
      { ...DEFAULT_RUNTIME, tasks: ['contact-form'] },
      { ...DEFAULT_RUNTIME, tasks: ['nightly'] },
    ]);
    expect(manifest.tasks.map((task) => task.environmentDelivery)).toEqual(['site', 'site']);
  });

  it('delivers the declared entries alone to a task whose SDK logs an undeclared read', async () => {
    const manifest = await manifestOf(TASKS_OF_0_10_0.map((task) => ({ ...task, runtime: DEFAULT_RUNTIME })));

    expect(manifest.tasks.map((task) => task.environmentDelivery)).toEqual(['declared', 'declared']);
  });
});
