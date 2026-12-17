import type { CloudApiAuthRule } from '@/sdk/domain/entities/cloud-api-auth-rule';
import type { CloudApiEnvironmentDeclaration } from '@/sdk/domain/entities/environment';
import type { StoreSchemaManifest } from '@/sdk/domain/entities/store-schema-export';

import { CloudTaskBundle } from './bundle-builder';
import { DeployBucketCredentials } from './deploy-bucket-credentials-provider';
import type {
  CloudApiPermission,
  CloudStoreDescriptor,
  CloudTaskDescriptor,
  CloudTaskTriggerDescriptor,
  CloudUserPoolDescriptor,
} from './cloud-descriptor-runner';

/**
 * One store of the deploy manifest: the settings the platform provisions from
 * and the exported current JSON Schema. `exportComplete` stays on the
 * descriptor and never enters the manifest.
 */
export interface DeployManifestStore {
  name: string;
  partitionKey: string;
  terminationProtection: boolean;
  schema: StoreSchemaManifest;
}

/** One user pool of the deploy manifest, with the project's default resolved and its federation settings. */
export type DeployManifestUserPool = CloudUserPoolDescriptor;

/** One merged grant a task declares on a store or a user pool. */
export type DeployManifestPermission = CloudApiPermission;

/**
 * One task of the deploy manifest. The platform reads it as data: the name
 * and the Lambda identify what to deploy, `kind` and `triggers` say how the
 * task is started, `permissions` and `environment` say what it needs, and
 * `auth` says who may call an `api` task.
 */
export interface DeployManifestTask {
  name: string;
  kind: 'task' | 'api';
  hash: string;
  lambdaName: string;
  /** The grants the task declares, sorted by kind then name; may be empty. */
  readonly permissions: readonly DeployManifestPermission[];
  /** The normalized `auth` rule; public for a task that is not an `api`. */
  readonly auth: CloudApiAuthRule;
  /** The environment entries the task declares, sorted by name; may be empty. */
  readonly environment: readonly CloudApiEnvironmentDeclaration[];
  /** The triggers the task declares: each with its kind and, for `http-api`, its route name. */
  readonly triggers: readonly CloudTaskTriggerDescriptor[];
}

/**
 * The function entry the manifest carried while every task was a Cloud API.
 */
export type DeployManifestFunction = DeployManifestTask;

/**
 * The deploy manifest. The `2026-12-17` version carries a `tasks` list where
 * every entry names its `kind`, its `triggers`, its `permissions` and its
 * `auth`, beside the `stores` (without access modes) and the `userPools`,
 * each with its `identityProviders` and `oauthCallbackPath`.
 * The platform also reads the older versions, whose `functions` it reads as
 * API tasks reached over HTTP, as long as they declare no store.
 */
export interface DeployManifest {
  apiVersion: '2026-12-17';
  readonly tasks: readonly DeployManifestTask[];
  /** The store list of the descriptor without `exportComplete`, an array that may be empty. */
  readonly stores: readonly DeployManifestStore[];
  /** The user pools the project declares, an array that may be empty. */
  readonly userPools: readonly DeployManifestUserPool[];
}

export interface UploadDeployArtifactsInput {
  bundles: CloudTaskBundle[];
  credentials: DeployBucketCredentials;
  /** The stores the project declares. */
  stores: readonly CloudStoreDescriptor[];
  /** The user pools the project declares. */
  userPools: readonly CloudUserPoolDescriptor[];
  /** Each task's kind, triggers, grants, auth rule and environment entries, by task name. */
  tasks: readonly CloudTaskDescriptor[];
}

export interface UploadDeployArtifactsResult {
  manifestEtag: string;
}

export interface IDeployBucketUploader {
  upload(input: UploadDeployArtifactsInput): Promise<UploadDeployArtifactsResult>;
}
