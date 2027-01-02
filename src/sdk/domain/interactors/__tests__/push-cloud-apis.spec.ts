import { describe, expect, it, vi } from 'vitest';

import { EMPTY_CLOUD_DEPLOY_CHANGES } from '@/sdk/domain/entities/cloud-deploy-changes';
import { PUBLIC_CLOUD_API_AUTH_RULE } from '@/sdk/domain/entities/cloud-api-auth-rule';
import { cloudLambdaNamesOf } from '@/sdk/infra/adapters/task-lambda-name';
import type { CloudDeployStatus } from '@/sdk/domain/entities/cloud-deploy-status';
import type { IBundleBuilder, BundleBuilderInput, CloudTaskBundle } from '@/sdk/domain/ports/out/bundle-builder';
import type { DeployBucketCredentials, IDeployBucketCredentialsProvider } from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import type { IDeployBucketUploader, UploadDeployArtifactsInput } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import type { ICloudApiDeployTrigger } from '@/sdk/domain/ports/out/cloud-api-deploy-trigger';
import type { CloudDescriptor, CloudDescriptorRunInput } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { ICloudApiDeployStatusReader } from '@/sdk/domain/ports/out/cloud-api-deploy-status-reader';
import { WaldeCloudDeployError, WaldeConfigurationError } from '@/sdk/domain/errors';
import { AwaitCloudDeployOutcome } from '../cloud/await-cloud-deploy-outcome';
import type { ReadCloudDescriptor } from '../cloud/read-cloud-descriptor';
import { FindUndeclaredEnvironmentReads } from '../cloud/find-undeclared-environment-reads';
import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { bundleContentsOf } from '@/sdk/domain/ports/out/__tests__/bundle-contents-of';
import { PushCloudApis } from '../cloud/push-cloud-apis';
import { PushCloudTasks, UNCONFIRMED_DEPLOY_WARNING } from '../cloud/push-cloud-tasks';

interface Harness {
  order: string[];
  discard: ReturnType<typeof vi.fn>;
  pushApis: PushCloudApis;
  pushTasks: PushCloudTasks;
  descriptorInput: () => CloudDescriptorRunInput | undefined;
  uploaded: () => UploadDeployArtifactsInput | undefined;
  bundleInput: () => BundleBuilderInput | undefined;
  descriptorExecute: ReturnType<typeof vi.fn>;
  statusRead: ReturnType<typeof vi.fn>;
}

const DESCRIPTOR: CloudDescriptor = {
  stores: [{
    name: 'leads',
    partitionKey: 'email',
    terminationProtection: true,
    schema: { currentVersion: '', versionCount: 0, jsonSchema: {} },
    exportComplete: true,
  }],
  agents: [],
  agentProfiles: [],
  agentSteps: [],
  feeds: [],
  userPools: [{
    name: 'users',
    default: true,
    selfSignUp: false,
    groups: [{ name: 'admin', terminationProtection: true }],
    attributes: [],
    passwordPolicy: {
      minimumLength: 8,
      requireUppercase: true,
      requireLowercase: true,
      requireNumbers: true,
      requireSymbols: false,
    },
    mfa: 'off',
    terminationProtection: true,
  }],
  tasks: [{
    name: 'contact-form',
    kind: 'api',
    triggers: [{ kind: 'http-api', routeName: 'contact-form' }],
    permissions: [{ kind: 'store', name: 'leads', capabilities: ['read', 'write'] }],
    auth: PUBLIC_CLOUD_API_AUTH_RULE,
    runtime: { kind: 'dedicated', memoryMb: 512, timeoutSeconds: 30 },
  }],
  workflows: [],
  workflowUpgrades: [],
  warnings: [],
};

const CREDENTIALS: DeployBucketCredentials = {
  accessKeyId: 'ak',
  secretAccessKey: 'sk',
  sessionToken: 'st',
  bucketName: 'site-1-deploy',
  region: 'eu-central-1',
  bundleEncodings: ['raw'],
};

const TASK_PUSH = {
  siteId: 'site-1',
  taskFiles: [{ filePath: '/project/src/tasks/contact-form.ts', sourceKind: 'tasks' as const }],
  storeFilePaths: [],
  userPoolFilePaths: [],
  storesDirectoryPath: '/project/src/stores',
  projectRootPath: '/project',
};

function harness(
  descriptor: CloudDescriptor = DESCRIPTOR,
  statuses: CloudDeployStatus[] = [{ deployId: 'site-1-deploy-1', state: 'completed' }],
): Harness {
  const order: string[] = [];
  let descriptorInput: CloudDescriptorRunInput | undefined;
  let uploaded: UploadDeployArtifactsInput | undefined;
  let bundleInput: BundleBuilderInput | undefined;

  const discard = vi.fn(async (): Promise<void> => undefined);
  const bundleBuilder: IBundleBuilder = {
    build: vi.fn(async (input: BundleBuilderInput): Promise<CloudTaskBundle[]> => {
      order.push('bundles');
      bundleInput = input;
      return input.tasks.map((task) => ({ name: task.name, lambdaName: `site-1-${task.name}`, hash: 'sha256:x', sharedLambda: false, bundle: bundleContentsOf(new Uint8Array([1])), sourceFilePaths: [], builtinImports: [] }));
    }),
    discard,
  };
  const credentialsProvider: IDeployBucketCredentialsProvider = {
    request: vi.fn(async (): Promise<DeployBucketCredentials> => {
      order.push('credentials');
      return CREDENTIALS;
    }),
  };
  const uploader: IDeployBucketUploader = {
    upload: vi.fn(async (input: UploadDeployArtifactsInput): Promise<{ manifestEtag: string }> => {
      order.push('upload');
      uploaded = input;
      return { manifestEtag: 'etag-1' };
    }),
  };
  const deployTrigger: ICloudApiDeployTrigger = {
    trigger: vi.fn(async () => {
      order.push('trigger');
      return { deployId: 'site-1-deploy-1' };
    }),
  };
  const remaining = [...statuses];
  const statusReader: ICloudApiDeployStatusReader = {
    read: vi.fn(async (): Promise<CloudDeployStatus> => {
      order.push('status');
      return remaining.length > 1 ? remaining.shift()! : remaining[0];
    }),
  };
  const deployOutcome = new AwaitCloudDeployOutcome(statusReader, { sleep: async () => undefined });
  const descriptorReader = {
    execute: vi.fn(async (input: CloudDescriptorRunInput): Promise<CloudDescriptor> => {
      order.push('descriptor');
      descriptorInput = input;
      return descriptor;
    }),
  };

  const agentBundlesChecker = { execute: vi.fn(async (): Promise<void> => undefined) };
  const undeclaredReadsFinder = new FindUndeclaredEnvironmentReads(new FileSystemScaffoldingRepo());
  return {
    order,
    discard,
    agentBundlesChecker,
    pushApis: new PushCloudApis(bundleBuilder, credentialsProvider, uploader, deployTrigger, deployOutcome, descriptorReader as unknown as ReadCloudDescriptor, undeclaredReadsFinder, agentBundlesChecker, cloudLambdaNamesOf),
    pushTasks: new PushCloudTasks(bundleBuilder, credentialsProvider, uploader, deployTrigger, deployOutcome, descriptorReader as unknown as ReadCloudDescriptor, undeclaredReadsFinder, agentBundlesChecker, cloudLambdaNamesOf),
    descriptorInput: (): CloudDescriptorRunInput | undefined => descriptorInput,
    uploaded: (): UploadDeployArtifactsInput | undefined => uploaded,
    bundleInput: (): BundleBuilderInput | undefined => bundleInput,
    descriptorExecute: descriptorReader.execute as unknown as ReturnType<typeof vi.fn>,
    statusRead: statusReader.read as unknown as ReturnType<typeof vi.fn>,
  };
}

describe('PushCloudTasks', () => {
  it('uploads nothing when the bundle of an agent is refused', async () => {
    const h = harness();
    h.agentBundlesChecker.execute.mockRejectedValue(new WaldeConfigurationError('The agent cannot start.'));
    const result = await h.pushTasks.execute({
      siteId: 'site-1',
      taskFiles: [{ filePath: '/project/src/tasks/contact-form.ts', sourceKind: 'tasks' }],
      storeFilePaths: [],
      userPoolFilePaths: [],
      storesDirectoryPath: '/project/src/stores',
      projectRootPath: '/project',
    });
    expect(result.isErr() && result.error.message).toBe('The agent cannot start.');
    expect(h.discard).toHaveBeenCalled();
    expect(h.order).toEqual(['descriptor', 'bundles']);
  });

  it('reads the descriptor first, then builds one bundle per task with its kind and uploads them', async () => {
    const h = harness();
    const result = await h.pushTasks.execute({
      siteId: 'site-1',
      taskFiles: [{ filePath: '/project/src/tasks/contact-form.ts', sourceKind: 'tasks' }],
      storeFilePaths: ['/project/src/stores/leads.ts'],
      userPoolFilePaths: [],
      storesDirectoryPath: '/project/src/stores',
      projectRootPath: '/project',
    });

    expect(result.isOk()).toBe(true);
    expect(h.order).toEqual(['descriptor', 'bundles', 'credentials', 'upload', 'trigger', 'status']);
    expect(h.descriptorInput()).toEqual({
      taskFilePaths: [{ filePath: '/project/src/tasks/contact-form.ts', sourceKind: 'tasks' }],
      storeFilePaths: ['/project/src/stores/leads.ts'],
      userPoolFilePaths: [],
      chartFilePaths: [],
      ledgerFilePaths: [],
      fileFilePaths: [],
      feedFilePaths: [],
      storesDirectoryPath: '/project/src/stores',
    });
    expect(h.bundleInput()).toEqual({
      siteId: 'site-1',
      tasks: [{ name: 'contact-form', kind: 'api', filePath: '/project/src/tasks/contact-form.ts', routeName: 'contact-form' }],
      userPoolFilePaths: [],
      sharedLambdas: [],
      feedFilePaths: [],
    });
    expect(h.uploaded()?.tasks).toEqual(DESCRIPTOR.tasks);
  });
});

describe('PushCloudApis', () => {
  it('delegates to PushCloudTasks, reading every file as a handler of the legacy APIs directory', async () => {
    const h = harness();
    const result = await h.pushApis.execute({
      siteId: 'site-1',
      filePaths: ['/project/src/apis/contact-form.ts'],
      storeFilePaths: ['/project/src/stores/leads.ts'],
      userPoolFilePaths: ['/project/src/user-pools/users.ts'],
      storesDirectoryPath: '/project/src/stores',
      projectRootPath: '/project',
    });

    expect(result.isOk()).toBe(true);
    expect(h.order).toEqual(['descriptor', 'bundles', 'credentials', 'upload', 'trigger', 'status']);
    expect(h.descriptorInput()).toEqual({
      taskFilePaths: [{ filePath: '/project/src/apis/contact-form.ts', sourceKind: 'apis' }],
      storeFilePaths: ['/project/src/stores/leads.ts'],
      userPoolFilePaths: ['/project/src/user-pools/users.ts'],
      chartFilePaths: [],
      ledgerFilePaths: [],
      fileFilePaths: [],
      feedFilePaths: [],
      storesDirectoryPath: '/project/src/stores',
    });
    expect(h.bundleInput()).toEqual({
      siteId: 'site-1',
      tasks: [{ name: 'contact-form', kind: 'api', filePath: '/project/src/apis/contact-form.ts', routeName: 'contact-form' }],
      userPoolFilePaths: ['/project/src/user-pools/users.ts'],
      sharedLambdas: [],
      feedFilePaths: [],
    });
  });

  it('hands the uploader the bundles, the store list, the user pool list and each task descriptor', async () => {
    const h = harness();
    await h.pushApis.execute({
      siteId: 'site-1',
      filePaths: ['/project/src/apis/contact-form.ts'],
      storeFilePaths: ['/project/src/stores/leads.ts'],
      userPoolFilePaths: ['/project/src/user-pools/users.ts'],
      storesDirectoryPath: '/project/src/stores',
      projectRootPath: '/project',
    });

    const uploaded = h.uploaded();
    expect(uploaded?.credentials).toEqual(CREDENTIALS);
    expect(uploaded?.bundles.map((built) => built.name)).toEqual(['contact-form']);
    expect(uploaded?.stores).toEqual(DESCRIPTOR.stores);
    expect(uploaded?.userPools).toEqual(DESCRIPTOR.userPools);
    expect(uploaded?.tasks).toEqual(DESCRIPTOR.tasks);
  });

  it('stops before any bundle is built when the descriptor is refused', async () => {
    const h = harness();
    h.descriptorExecute.mockRejectedValueOnce(
      new WaldeConfigurationError('Store file "/project/src/stores/leads.ts" breaks rule 2'),
    );

    const result = await h.pushApis.execute({
      siteId: 'site-1',
      filePaths: ['/project/src/apis/contact-form.ts'],
      storeFilePaths: ['/project/src/stores/leads.ts'],
      userPoolFilePaths: [],
      storesDirectoryPath: '/project/src/stores',
      projectRootPath: '/project',
    });

    expect(result.isErr()).toBe(true);
    expect(result.unwrapErr()).toBeInstanceOf(WaldeConfigurationError);
    expect(result.unwrapErr().message).toContain('leads.ts');
    expect(h.descriptorExecute).toHaveBeenCalledTimes(1);
    expect(h.order).toEqual([]);
    expect(h.bundleInput()).toBeUndefined();
    expect(h.uploaded()).toBeUndefined();
  });

  it('resolves to CloudDeployResult with authSummary built from the descriptor', async () => {
    const h = harness();
    const result = await h.pushApis.execute({
      siteId: 'site-1',
      filePaths: ['/project/src/apis/contact-form.ts'],
      storeFilePaths: [],
      userPoolFilePaths: [],
      storesDirectoryPath: '/project/src/stores',
      projectRootPath: '/project',
    });
    expect(result.unwrap()).toEqual({
      deployId: 'site-1-deploy-1',
      deployState: 'completed',
      changes: EMPTY_CLOUD_DEPLOY_CHANGES,
      publishedTaskVersions: [],
      keptTaskVersions: [],
      publishedWorkflows: [],
      containerWarnings: [],
      created: [],
      updated: [],
      deleted: [],
      warnings: [],
      unconfiguredRequired: [],
      unconfiguredRequiredEntries: [],
      undeclaredReads: [],
      authSummary: {
        defaultPool: 'users',
        public: [{ name: 'contact-form', detail: '' }],
        authenticated: [],
        restricted: [],
      },
      triggerSummary: [],
      workflowTriggerSummary: [],
      sharedLambdas: [],
      containerPools: [],
      customPaths: [],
    });
  });

  it('propagates descriptor warnings into CloudDeployResult.warnings', async () => {
    const h = harness();
    h.descriptorExecute.mockResolvedValueOnce({
      ...DESCRIPTOR,
      warnings: ["Store 'leads': part of schema 2026-12-05 cannot be checked by the platform. Edits from the hub, the CLI and the admin SDK skip those rules; your handlers still enforce them."],
    });

    const result = await h.pushApis.execute({
      siteId: 'site-1',
      filePaths: ['/project/src/apis/contact-form.ts'],
      storeFilePaths: ['/project/src/stores/leads.ts'],
      userPoolFilePaths: [],
      storesDirectoryPath: '/project/src/stores',
      projectRootPath: '/project',
    });

    expect(result.isOk()).toBe(true);
    expect(result.unwrap().warnings).toEqual([
      "Store 'leads': part of schema 2026-12-05 cannot be checked by the platform. Edits from the hub, the CLI and the admin SDK skip those rules; your handlers still enforce them.",
    ]);
  });

  it('waits for the deploy to leave pending before it answers', async () => {
    const h = harness(DESCRIPTOR, [
      { deployId: 'site-1-deploy-1', state: 'pending' },
      { deployId: 'site-1-deploy-1', state: 'pending' },
      { deployId: 'site-1-deploy-1', state: 'completed' },
    ]);
    const result = await h.pushTasks.execute(TASK_PUSH);

    expect(result.isOk()).toBe(true);
    expect(h.statusRead).toHaveBeenCalledTimes(3);
    expect(h.statusRead).toHaveBeenCalledWith({ siteId: 'site-1', deployId: 'site-1-deploy-1' });
  });

  it('errs with the platform refusal instead of reporting success (#1747)', async () => {
    const message = '[store/protected-removal] Store "qa-guard" has termination protection enabled and cannot be removed by a push.';
    const h = harness(DESCRIPTOR, [
      { deployId: 'site-1-deploy-1', state: 'pending' },
      {
        deployId: 'site-1-deploy-1',
        state: 'refused',
        stage: 'plan',
        reason: 'store/protected-removal',
        message,
        storeName: 'qa-guard',
      },
    ]);
    const result = await h.pushTasks.execute(TASK_PUSH);

    expect(result.isErr()).toBe(true);
    const error = result.unwrapErr();
    expect(error).toBeInstanceOf(WaldeCloudDeployError);
    expect(error.message).toBe(`The platform refused the cloud code deploy, so nothing in this push was applied. ${message}`);
    expect((error as WaldeCloudDeployError).outcome).toBe('refused');
    expect(error.details).toEqual({
      outcome: 'refused',
      deployId: 'site-1-deploy-1',
      stage: 'plan',
      reason: 'store/protected-removal',
      storeName: 'qa-guard',
    });
  });

  it('errs with deploy/busy when another deploy of the site held the lease past the wait (#1751)', async () => {
    const h = harness(DESCRIPTOR, [{
      deployId: 'site-1-deploy-1',
      state: 'refused',
      stage: 'lease',
      reason: 'deploy/busy',
      message: '[deploy/busy] Another deploy of this site was still running after 120 seconds, so this push was not applied. Push again once it has finished.',
    }]);
    const result = await h.pushTasks.execute(TASK_PUSH);

    expect(result.unwrapErr()).toBeInstanceOf(WaldeCloudDeployError);
    expect(result.unwrapErr().message).toContain('[deploy/busy]');
  });

  it('succeeds with a warning, as before the status route, when the platform cannot report the outcome', async () => {
    const h = harness(DESCRIPTOR, [{ deployId: 'site-1-deploy-1', state: 'unconfirmed' }]);
    const result = await h.pushTasks.execute(TASK_PUSH);

    expect(result.isOk()).toBe(true);
    expect(result.unwrap().warnings).toEqual([UNCONFIRMED_DEPLOY_WARNING]);
    expect(result.unwrap().deployState).toBe('unconfirmed');
    expect(result.unwrap().changes).toEqual(EMPTY_CLOUD_DEPLOY_CHANGES);
    expect(h.statusRead).toHaveBeenCalledTimes(1);
  });

  it('carries the completed deploy\'s id, state and changes (#1784)', async () => {
    const changes = { ...EMPTY_CLOUD_DEPLOY_CHANGES, tasksDeployed: 4, storesCreated: 1, userPoolsUpdated: 1, authorizersUpdated: 1 };
    const h = harness(DESCRIPTOR, [{
      deployId: 'site-1-deploy-1',
      state: 'completed',
      requestedAt: '2026-12-16T09:58:03.118Z',
      finishedAt: '2026-12-16T09:58:21.540Z',
      changes,
    }]);
    const pushed = (await h.pushTasks.execute(TASK_PUSH)).unwrap();

    expect(pushed).toMatchObject({ deployId: 'site-1-deploy-1', deployState: 'completed', changes, created: [], updated: [], deleted: [] });
    expect(pushed.warnings).not.toContain(UNCONFIRMED_DEPLOY_WARNING);
  });

  it('carries the task and workflow versions the platform reports', async () => {
    const versions = { publishedTaskVersions: ['orders.accept@5'], keptTaskVersions: ['orders.accept@3', 'orders.accept@4'], publishedWorkflows: ['handle-request@1'] };
    const h = harness(DESCRIPTOR, [{ deployId: 'site-1-deploy-1', state: 'completed', ...versions }]);
    expect((await h.pushTasks.execute(TASK_PUSH)).unwrap()).toMatchObject(versions);
  });

  it('carries what the platform says about the containers of the account', async () => {
    const warning = 'This account can run 6 vCPU at the same time and this project can use 16.';
    const h = harness(DESCRIPTOR, [{ deployId: 'site-1-deploy-1', state: 'completed', containerWarnings: [warning] }]);
    const pushed = (await h.pushTasks.execute(TASK_PUSH)).unwrap();

    expect(pushed.containerWarnings).toEqual([warning]);
    expect(pushed.warnings).toEqual([]);
  });

  it('warns of what the platform says about the workflows and the agents of the push', async () => {
    const warning = 'The schedule "launch" did not start the workflow "triage".';
    const h = harness(DESCRIPTOR, [{ deployId: 'site-1-deploy-1', state: 'completed', workflowWarnings: [warning], agentWarnings: ['Profile "day" runs without a tool.'] }]);
    const pushed = (await h.pushTasks.execute(TASK_PUSH)).unwrap();

    expect(pushed.warnings).toEqual([warning, 'Profile "day" runs without a tool.']);
    expect(pushed.containerWarnings).toEqual([]);
  });

  it('answers zero changes for a completed deploy whose platform reported none', async () => {
    const pushed = (await harness(DESCRIPTOR, [{ deployId: 'site-1-deploy-1', state: 'completed' }]).pushTasks.execute(TASK_PUSH)).unwrap();
    expect(pushed.deployState).toBe('completed');
    expect(pushed.changes).toEqual(EMPTY_CLOUD_DEPLOY_CHANGES);
  });

  it('errs when a phase of the deploy failed', async () => {
    const h = harness(DESCRIPTOR, [{ deployId: 'site-1-deploy-1', state: 'failed', stage: 'functions', message: 'Lambda answered 409' }]);
    const result = await h.pushTasks.execute(TASK_PUSH);

    expect(result.unwrapErr().message).toBe('The cloud code deploy failed during functions. Lambda answered 409');
    expect((result.unwrapErr() as WaldeCloudDeployError).outcome).toBe('failed');
  });
});

describe('AwaitCloudDeployOutcome', () => {
  it('errs with an unknown outcome when the deploy stays pending past the wait', async () => {
    let clock = 0;
    const read = vi.fn(async (): Promise<CloudDeployStatus> => ({ deployId: 'd-1', state: 'pending' }));
    const waiter = new AwaitCloudDeployOutcome({ read }, {
      pollIntervalMs: 2_000,
      timeoutMs: 10_000,
      now: () => clock,
      sleep: async (ms) => { clock += ms; },
    });

    const failure = await waiter.execute({ siteId: 'site-1', deployId: 'd-1' }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(WaldeCloudDeployError);
    expect((failure as WaldeCloudDeployError).outcome).toBe('unknown');
    expect(read).toHaveBeenCalledTimes(6);
  });

  // The platform ends a deploy after twenty minutes and records why at
  // eighteen (#1958): a push that gave up earlier would report an unknown
  // outcome for a deploy that is still running.
  it('waits twenty minutes by default, so it hears of a deploy that ran out of time', async () => {
    let clock = 0;
    const recordedAt = 18 * 60_000 + 30_000;
    const outOfTime: CloudDeployStatus = {
      deployId: 'd-1',
      state: 'failed',
      stage: 'stores',
      reason: 'deploy/out-of-time',
      message: '[deploy/out-of-time] This deploy had not finished after 18 minutes, so it stopped.',
    };
    const clockwork = { now: () => clock, sleep: async (ms: number) => { clock += ms; } };

    const failure = await new AwaitCloudDeployOutcome(
      { read: async () => (clock >= recordedAt ? outOfTime : { deployId: 'd-1', state: 'pending' }) },
      clockwork,
    ).execute({ siteId: 'site-1', deployId: 'd-1' }).catch((error: unknown) => error);

    expect((failure as WaldeCloudDeployError).outcome).toBe('failed');
    expect((failure as WaldeCloudDeployError).message).toContain('[deploy/out-of-time]');

    clock = 0;
    const silent = await new AwaitCloudDeployOutcome({ read: async () => ({ deployId: 'd-1', state: 'pending' }) }, clockwork)
      .execute({ siteId: 'site-1', deployId: 'd-1' }).catch((error: unknown) => error);
    expect((silent as WaldeCloudDeployError).outcome).toBe('unknown');
    expect(clock).toBe(20 * 60_000);
  });

  it('tolerates a failed status read, and errs after three in a row', async () => {
    const flaky = vi.fn()
      .mockRejectedValueOnce(new Error('socket hang up'))
      .mockResolvedValueOnce({ deployId: 'd-1', state: 'completed' });
    await expect(new AwaitCloudDeployOutcome({ read: flaky }, { sleep: async () => undefined }).execute({ siteId: 'site-1', deployId: 'd-1' }))
      .resolves.toEqual({ deployId: 'd-1', state: 'completed' });

    const broken = vi.fn().mockRejectedValue(new Error('404 Not Found'));
    const failure = await new AwaitCloudDeployOutcome({ read: broken }, { sleep: async () => undefined })
      .execute({ siteId: 'site-1', deployId: 'd-1' })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(WaldeCloudDeployError);
    expect((failure as WaldeCloudDeployError).message).toContain('404 Not Found');
    expect(broken).toHaveBeenCalledTimes(3);
  });
});
