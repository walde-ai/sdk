import * as fs from 'fs';
import * as path from 'path';
import type { S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';

import type { BundleBuilderInput } from '@/sdk/domain/ports/out/bundle-builder';
import type { CloudConnectorDescriptor, CloudDescriptorRunOutput, UnreadCloudDirectory } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { DEPLOY_MANIFEST_API_VERSION, type DeployManifest } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { DeployBucketS3Uploader } from '@/sdk/infra/adapters/deploy-bucket-s3-uploader';
import { cloudLambdaNamesOf } from '@/sdk/infra/adapters/task-lambda-name';
import { bundleContentsOf } from '@/sdk/domain/ports/out/__tests__/bundle-contents-of';
import { assertConnectors } from '../cloud/assert-connectors';
import { AwaitCloudDeployOutcome } from '../cloud/await-cloud-deploy-outcome';
import { FindUndeclaredEnvironmentReads } from '../cloud/find-undeclared-environment-reads';
import { PushCloudTasks } from '../cloud/push-cloud-tasks';
import { ReadCloudDescriptor } from '../cloud/read-cloud-descriptor';

/** What each published SDK really makes of one project, written by tools/scripts/build-published-sdk-fixtures.mjs. */
const FIXTURES = path.resolve(__dirname, '../../../../__fixtures__/published-sdks');
const VERSIONS = ['0.6.0', '0.7.0', '0.8.0', '0.9.1', '0.10.0'];
const DEFAULT_RUNTIME = { kind: 'dedicated', memoryMb: 512, timeoutSeconds: 30 } as const;

function outputOf(version: string): CloudDescriptorRunOutput {
  return (JSON.parse(fs.readFileSync(path.join(FIXTURES, `${version}.json`), 'utf-8')) as { descriptor: CloudDescriptorRunOutput }).descriptor;
}

/** Pushes what the runner read through the plan and the uploader. */
async function push(output: CloudDescriptorRunOutput): Promise<{ manifest: DeployManifest; warnings: readonly string[]; triggerSummary: unknown; bundled: BundleBuilderInput }> {
  const bundled: BundleBuilderInput[] = [];
  const uploads = new Map<string, unknown>();
  const s3 = {
    send: async ({ input }: { input: { Key: string; Body: unknown } }) => {
      uploads.set(input.Key, input.Body);
      return { ETag: 'etag-1' };
    },
  } as unknown as S3Client;
  const interactor = new PushCloudTasks(
    {
      build: async (input) => {
        bundled.push(input);
        return [
          ...input.tasks.map((task) => ({ name: task.name, lambdaName: `site-1-${task.name}`, hash: 'sha256:x', sharedLambda: false, bundle: bundleContentsOf(''), sourceFilePaths: [] })),
          ...(input.agents ?? []).map((agent) => ({
            name: agent.taskName, lambdaName: `site-1-${agent.taskName}`, hash: 'sha256:x', sharedLambda: false, bundle: bundleContentsOf(''), sourceFilePaths: [], agentDefinitionHash: 'sha256:y',
          })),
        ];
      },
      discard: async () => undefined,
    },
    { request: async () => ({ accessKeyId: 'ak', secretAccessKey: 'sk', sessionToken: 'st', bucketName: 'site-1-deploy', region: 'eu-central-1', bundleEncodings: ['raw'] }) },
    new DeployBucketS3Uploader({ createS3Client: () => s3 }),
    { trigger: async () => ({ deployId: 'deploy-1' }) },
    new AwaitCloudDeployOutcome({ read: async () => ({ deployId: 'deploy-1', state: 'completed' }) }, { sleep: async () => undefined }),
    new ReadCloudDescriptor({ run: async () => output }),
    new FindUndeclaredEnvironmentReads({ readFile: async () => '' } as unknown as IScaffoldingRepo),
    { execute: async () => undefined },
    cloudLambdaNamesOf,
  );
  const outcome = await interactor.execute({
    siteId: 'site-1',
    taskFiles: Object.values(output.taskFiles).map((filePath) => ({ filePath, sourceKind: 'tasks' as const })),
    storeFilePaths: [],
    userPoolFilePaths: [],
    storesDirectoryPath: '/project/dev/cloud/src/stores',
    projectRootPath: '/project',
  });
  const { warnings, triggerSummary } = outcome.unwrap();
  return { manifest: JSON.parse(String(uploads.get('deploy-manifest.json'))) as DeployManifest, warnings: warnings ?? [], triggerSummary, bundled: bundled[0] };
}

describe('PushCloudTasks with the descriptors of the published SDKs', () => {
  it.each(VERSIONS)('completes the push of a project on %s, each task in a Lambda of its own with the configuration of the site', async (version) => {
    const output = outputOf(version);
    const { manifest, triggerSummary } = await push(output);
    const names = output.tasks.map(({ name }) => name);

    expect(manifest.runtimes).toEqual(names.map((name) => ({ ...DEFAULT_RUNTIME, tasks: [name] })));
    expect(manifest.tasks.map((task) => [task.name, task.environmentDelivery])).toEqual(names.map((name) => [name, 'site']));
    expect(manifest.stores).toMatchObject([{ name: 'leads', partitionKey: 'email', sortKey: '', indexes: [] }]);
    expect(triggerSummary).toEqual(names.includes('nightly') ? [expect.objectContaining({ taskName: 'nightly', runsIn: 'lambda' })] : []);
  });

  it('names each directory the SDK has no reader for in one warning', async () => {
    const { warnings } = await push(outputOf('0.10.0'));

    expect(warnings).toEqual(['tools', 'skills', 'feeds', 'agents', 'connectors', 'workflows', 'cases'].map((directory) => {
      const declared = directory === 'cases' ? 'case categories' : directory;
      return `dev/cloud/src/${directory} was not read: the @walde.ai/sdk installed in dev/cloud does not support ${declared}. If this folder declares ${declared}, update the package and push again.`;
    }));
  });

  it.each<[UnreadCloudDirectory[], string]>([
    [[], DEPLOY_MANIFEST_API_VERSION],
    [['tools', 'skills'], DEPLOY_MANIFEST_API_VERSION],
    [['templates'], '2027-01-10'],
    [['steps', 'templates'], '2026-12-30'],
    [['steps'], '2026-12-30'],
    [['steps', 'cases'], '2026-12-27'],
    [['cases'], '2026-12-27'],
    [['agents', 'cases'], '2026-12-26'],
    [['connectors'], '2026-12-24'],
    [['cases', 'agents', 'connectors', 'workflows'], '2026-12-23'],
    [['feeds', 'agents', 'steps', 'connectors', 'workflows', 'cases'], '2026-12-21'],
  ])('writes the manifest of a push that left %j unread as %s, so the site keeps what the SDK does not know', async (unreadDirectories, apiVersion) => {
    const { manifest } = await push({ ...outputOf('0.10.0'), unreadDirectories });

    expect(manifest.apiVersion).toBe(apiVersion);
  });

  it('compares the runtime of a connector\'s tool with tasks that carry none', async () => {
    const connector = {
      name: 'stripe', environment: [],
      tools: [{ key: 'refund', taskName: 'stripe-refund', runtime: { kind: 'pooled', name: 'payments', memoryMb: 512, timeoutSeconds: 30 } }],
    } as unknown as CloudConnectorDescriptor;
    const { tasks } = await new ReadCloudDescriptor({ run: async () => outputOf('0.10.0') }).execute({
      storesDirectoryPath: '/project/dev/cloud/src/stores', storeFilePaths: [], userPoolFilePaths: [], taskFilePaths: [],
    });

    expect(() => assertConnectors({ connectors: [connector], tasks, userPools: [], skillNames: [] })).not.toThrow();
    // The reader itself hands the rule complete tasks as well.
    await expect(new ReadCloudDescriptor({ run: async () => ({ ...outputOf('0.10.0'), connectors: [connector] }) }).execute({
      storesDirectoryPath: '/project/dev/cloud/src/stores', storeFilePaths: [], userPoolFilePaths: [], taskFilePaths: [],
    })).resolves.toMatchObject({ connectors: [{ name: 'stripe' }] });
  });

  describe('of release 2, which npm does not have yet', () => {
    const { descriptor, workflows } = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'release-2.json'), 'utf-8')) as Pick<Required<CloudDescriptorRunOutput>, 'workflows'> & { descriptor: CloudDescriptorRunOutput };

    it('deploys the agents, the connectors and the categories it reads, and nothing that it does not know', async () => {
      const { manifest, bundled } = await push({ ...descriptor, unreadDirectories: [] });

      expect(manifest.apiVersion).toBe(DEPLOY_MANIFEST_API_VERSION);
      expect(manifest.agents.map(({ name }) => name)).toEqual(['support']);
      expect(manifest.connectors.map(({ name }) => name)).toEqual(['stripe']);
      expect(manifest.caseCategories).toEqual(['orders']);
      expect(manifest.tasks.map((task) => task.stepContract)).toEqual(manifest.tasks.map(() => null));
      expect(manifest.tasks.flatMap((task) => task.connectors)).toEqual([]);
      expect(bundled.agents).toMatchObject([{ agent: { name: 'support', connectors: [] }, tools: [{ fileName: 'find-order' }] }]);
      expect(bundled.agents![0].step).toBeUndefined();
    });

    it('keeps the agent steps of the site when it left the steps directory unread', async () => {
      const { manifest, warnings } = await push(descriptor);

      expect(manifest.apiVersion).toBe('2026-12-30');
      expect(warnings).toContain('dev/cloud/src/steps was not read: the @walde.ai/sdk installed in dev/cloud does not support agent steps. If this folder declares agent steps, update the package and push again.');
    });

    it('refuses a workflow, whose tasks its runtime cannot run as steps', async () => {
      await expect(push({ ...descriptor, workflows })).rejects.toThrow(
        'The cloud code cannot be pushed. The workflow "handle-request" runs the task "classify" as a step, and the @walde.ai/sdk installed in dev/cloud is too old for that. Update @walde.ai/sdk in the project and push it again.',
      );
    });
  });
});
