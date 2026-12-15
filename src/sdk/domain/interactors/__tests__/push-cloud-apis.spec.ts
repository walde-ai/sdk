import { describe, expect, it, vi } from 'vitest';

import { PUBLIC_CLOUD_API_AUTH_RULE } from '@/sdk/domain/entities/cloud-api-auth-rule';
import { EMPTY_CLOUD_API_AUTH_SUMMARY } from '@/sdk/domain/entities/cloud-api-auth-summary';
import type { IBundleBuilder, BundleBuilderInput, CloudTaskBundle } from '@/sdk/domain/ports/out/bundle-builder';
import type { DeployBucketCredentials, IDeployBucketCredentialsProvider } from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import type { IDeployBucketUploader, UploadDeployArtifactsInput } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import type { ICloudApiDeployTrigger } from '@/sdk/domain/ports/out/cloud-api-deploy-trigger';
import type { CloudDescriptor, CloudDescriptorRunInput } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { ReadCloudDescriptor } from '../cloud/read-cloud-descriptor';
import { PushCloudApis } from '../cloud/push-cloud-apis';
import { PushCloudTasks } from '../cloud/push-cloud-tasks';

interface Harness {
  order: string[];
  pushApis: PushCloudApis;
  pushTasks: PushCloudTasks;
  descriptorInput: () => CloudDescriptorRunInput | undefined;
  uploaded: () => UploadDeployArtifactsInput | undefined;
  bundleInput: () => BundleBuilderInput | undefined;
  descriptorExecute: ReturnType<typeof vi.fn>;
}

const DESCRIPTOR: CloudDescriptor = {
  stores: [{
    name: 'leads',
    partitionKey: 'email',
    terminationProtection: true,
    schema: { currentVersion: '', versionCount: 0, jsonSchema: {} },
    exportComplete: true,
  }],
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
  }],
  warnings: [],
};

const CREDENTIALS: DeployBucketCredentials = {
  accessKeyId: 'ak',
  secretAccessKey: 'sk',
  sessionToken: 'st',
  bucketName: 'site-1-deploy',
  region: 'eu-central-1',
};

function harness(descriptor: CloudDescriptor = DESCRIPTOR): Harness {
  const order: string[] = [];
  let descriptorInput: CloudDescriptorRunInput | undefined;
  let uploaded: UploadDeployArtifactsInput | undefined;
  let bundleInput: BundleBuilderInput | undefined;

  const bundleBuilder: IBundleBuilder = {
    build: vi.fn(async (input: BundleBuilderInput): Promise<CloudTaskBundle[]> => {
      order.push('bundles');
      bundleInput = input;
      return input.tasks.map((task) => ({ name: task.name, lambdaName: `site-1-${task.name}`, hash: 'sha256:x', bundle: new Uint8Array([1]) }));
    }),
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
      return {
        created: ['contact-form'],
        updated: [],
        deleted: [],
        warnings: [],
        unconfiguredRequired: [],
        authSummary: EMPTY_CLOUD_API_AUTH_SUMMARY,
      };
    }),
  };
  const descriptorReader = {
    execute: vi.fn(async (input: CloudDescriptorRunInput): Promise<CloudDescriptor> => {
      order.push('descriptor');
      descriptorInput = input;
      return descriptor;
    }),
  };

  return {
    order,
    pushApis: new PushCloudApis(bundleBuilder, credentialsProvider, uploader, deployTrigger, descriptorReader as unknown as ReadCloudDescriptor),
    pushTasks: new PushCloudTasks(bundleBuilder, credentialsProvider, uploader, deployTrigger, descriptorReader as unknown as ReadCloudDescriptor),
    descriptorInput: (): CloudDescriptorRunInput | undefined => descriptorInput,
    uploaded: (): UploadDeployArtifactsInput | undefined => uploaded,
    bundleInput: (): BundleBuilderInput | undefined => bundleInput,
    descriptorExecute: descriptorReader.execute as unknown as ReturnType<typeof vi.fn>,
  };
}

describe('PushCloudTasks', () => {
  it('reads the descriptor first, then builds one bundle per task with its kind and uploads them', async () => {
    const h = harness();
    const result = await h.pushTasks.execute({
      siteId: 'site-1',
      taskFiles: [{ filePath: '/project/src/tasks/contact-form.ts', sourceKind: 'tasks' }],
      storeFilePaths: ['/project/src/stores/leads.ts'],
      userPoolFilePaths: [],
      storesDirectoryPath: '/project/src/stores',
    });

    expect(result.isOk()).toBe(true);
    expect(h.order).toEqual(['descriptor', 'bundles', 'credentials', 'upload', 'trigger']);
    expect(h.descriptorInput()).toEqual({
      taskFilePaths: [{ filePath: '/project/src/tasks/contact-form.ts', sourceKind: 'tasks' }],
      storeFilePaths: ['/project/src/stores/leads.ts'],
      userPoolFilePaths: [],
      storesDirectoryPath: '/project/src/stores',
    });
    expect(h.bundleInput()).toEqual({
      siteId: 'site-1',
      tasks: [{ name: 'contact-form', kind: 'api', filePath: '/project/src/tasks/contact-form.ts' }],
      userPoolFilePaths: [],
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
    });

    expect(result.isOk()).toBe(true);
    expect(h.order).toEqual(['descriptor', 'bundles', 'credentials', 'upload', 'trigger']);
    expect(h.descriptorInput()).toEqual({
      taskFilePaths: [{ filePath: '/project/src/apis/contact-form.ts', sourceKind: 'apis' }],
      storeFilePaths: ['/project/src/stores/leads.ts'],
      userPoolFilePaths: ['/project/src/user-pools/users.ts'],
      storesDirectoryPath: '/project/src/stores',
    });
    expect(h.bundleInput()).toEqual({
      siteId: 'site-1',
      tasks: [{ name: 'contact-form', kind: 'api', filePath: '/project/src/apis/contact-form.ts' }],
      userPoolFilePaths: ['/project/src/user-pools/users.ts'],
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
    });
    expect(result.unwrap()).toEqual({
      created: ['contact-form'],
      updated: [],
      deleted: [],
      warnings: [],
      unconfiguredRequired: [],
      authSummary: {
        defaultPool: 'users',
        public: [{ name: 'contact-form', detail: '' }],
        authenticated: [],
        restricted: [],
      },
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
    });

    expect(result.isOk()).toBe(true);
    expect(result.unwrap().warnings).toEqual([
      "Store 'leads': part of schema 2026-12-05 cannot be checked by the platform. Edits from the hub, the CLI and the admin SDK skip those rules; your handlers still enforce them.",
    ]);
  });
});
