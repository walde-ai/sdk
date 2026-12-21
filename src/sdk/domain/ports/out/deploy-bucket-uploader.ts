import type { CloudApiAuthRule } from '@/sdk/domain/entities/cloud-api-auth-rule';
import type { CloudApiEnvironmentDeclaration } from '@/sdk/domain/entities/environment';
import type { StoreSchemaManifest } from '@/sdk/domain/entities/store-schema-export';

import { CloudTaskBundle } from './bundle-builder';
import { DeployBucketCredentials } from './deploy-bucket-credentials-provider';
import type {
  CloudApiPermission,
  CloudChartDescriptor,
  CloudFilesDescriptor,
  CloudLedgerDescriptor,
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
  /** The sort key attribute, or the empty string for none. */
  sortKey: string;
  /** The store's indexes, at most five; each `sortKey` is the empty string for none. */
  indexes: readonly { name: string; partitionKey: string; sortKey: string }[];
  terminationProtection: boolean;
  schema: StoreSchemaManifest;
}

/**
 * One chart of accounts of the deploy manifest: its name, its termination
 * protection, and its properties' current version exported to JSON Schema.
 */
export type DeployManifestChart = CloudChartDescriptor;

/** One ledger of the deploy manifest: its name, its chart's name and its termination protection. */
export type DeployManifestLedger = CloudLedgerDescriptor;

/** One file store of the deploy manifest: its name, `access`, `accept`, `maxSizeBytes` and termination protection. */
export type DeployManifestFileStore = CloudFilesDescriptor;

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
  /** The triggers the task declares: the HTTP route of an `api` task, or the schedule and event triggers of a plain task. */
  readonly triggers: readonly CloudTaskTriggerDescriptor[];
}

/**
 * The function entry the manifest carried while every task was a Cloud API.
 */
export type DeployManifestFunction = DeployManifestTask;

/**
 * The deploy manifest. The `2026-12-21` version carries the `files`, the
 * file stores the project declares, beside everything of `2026-12-20`, and
 * a task's permissions may name a file store (kind `files`). The
 * `2026-12-20` version carries the `ledgers`
 * beside everything of `2026-12-19`, and a task's permissions may name a
 * ledger. The `2026-12-19` version carries the `charts` beside
 * everything of `2026-12-18`, and a task's permissions may name a chart. The
 * `2026-12-18` version carries every store's `sortKey` and `indexes` beside
 * everything of `2026-12-17`. The `2026-12-17` version carries a `tasks` list where
 * every entry names its `kind`, its `triggers`, its `permissions` and its
 * everything of `2026-12-17`. The `2026-12-17` version carries a `tasks` list where
 * every entry names its `kind`, its `triggers` (an `http-api` route, or
 * `schedule` and `event` triggers under their ids), its `permissions` and
 * its `auth`, beside the `stores` (without access modes) and the `userPools`
 * each with its `identityProviders` and `oauthCallbackPath`.
 * The platform also reads the older versions, whose `functions` it reads as
 * API tasks reached over HTTP, as long as they declare no store.
 */
export interface DeployManifest {
  apiVersion: '2026-12-21';
  readonly tasks: readonly DeployManifestTask[];
  /** The store list of the descriptor without `exportComplete`, an array that may be empty. */
  readonly stores: readonly DeployManifestStore[];
  /** The charts of accounts the project declares, sorted by name; an array that may be empty. */
  readonly charts: readonly DeployManifestChart[];
  /** The ledgers the project declares, sorted by name; an array that may be empty. */
  readonly ledgers: readonly DeployManifestLedger[];
  /** The file stores the project declares, sorted by name; an array that may be empty. */
  readonly files: readonly DeployManifestFileStore[];
  /** The user pools the project declares, an array that may be empty. */
  readonly userPools: readonly DeployManifestUserPool[];
}

export interface UploadDeployArtifactsInput {
  bundles: CloudTaskBundle[];
  credentials: DeployBucketCredentials;
  /** The stores the project declares. */
  stores: readonly CloudStoreDescriptor[];
  /** The charts of accounts the project declares; absent means none. */
  charts?: readonly CloudChartDescriptor[];
  /** The ledgers the project declares; absent means none. */
  ledgers?: readonly CloudLedgerDescriptor[];
  /** The file stores the project declares; absent means none. */
  files?: readonly CloudFilesDescriptor[];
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
