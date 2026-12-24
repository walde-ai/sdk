import type { CloudApiAuthRule } from '@/sdk/domain/entities/cloud-api-auth-rule';
import type { CloudApiEnvironmentDeclaration } from '@/sdk/domain/entities/environment';
import type { PlannedSharedLambda, SharedRuntimeKind } from '@/sdk/domain/entities/shared-lambda';
import type { StoreSchemaManifest } from '@/sdk/domain/entities/store-schema-export';

import { CloudTaskBundle } from './bundle-builder';
import { DeployBucketCredentials } from './deploy-bucket-credentials-provider';
import type {
  CloudApiPermission,
  CloudChartDescriptor,
  CloudFeedDescriptor,
  CloudFilesDescriptor,
  CloudLedgerDescriptor,
  CloudStoreDescriptor,
  CloudFeedGateDescriptor,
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

/**
 * One feed of the deploy manifest: its name, its normalized rule, whether it
 * has parameters, and how it declares `authorize`. The grants of a feed are
 * on the gate task.
 */
export type DeployManifestFeed = Omit<CloudFeedDescriptor, 'permissions'>;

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
  kind: (CloudTaskDescriptor | CloudFeedGateDescriptor)['kind'];
  hash: string;
  lambdaName: string;
  /** The grants the task declares, sorted by kind then name; may be empty. */
  readonly permissions: readonly DeployManifestPermission[];
  /** The normalized `auth` rule; public for a task that is not an `api`. */
  readonly auth: CloudApiAuthRule;
  /** The environment entries the task declares, sorted by name; may be empty. */
  readonly environment: readonly CloudApiEnvironmentDeclaration[];
  /** Whether the task's Lambda receives the entries it declares, or those of the whole site. */
  readonly environmentDelivery: 'declared' | 'site';
  /** The triggers the task declares: the HTTP route of an `api` task, or the schedule and event triggers of a plain task. */
  readonly triggers: readonly CloudTaskTriggerDescriptor[];
}

/**
 * One runtime of the deploy manifest and the tasks that run in it: exactly
 * one for `dedicated`, a Lambda of the task's own. The entries form a union
 * discriminated by `kind`, and every task belongs to exactly one of them.
 */
export interface DeployManifestDedicatedRuntime {
  kind: 'dedicated';
  readonly tasks: readonly [string];
  memoryMb: number;
  timeoutSeconds: number;
}

/**
 * One shared Lambda of a `grouped` or `pooled` runtime: a `grouped` runtime
 * has one entry per access set among its tasks. The platform computes the set
 * of each task again and refuses an entry that does not match.
 */
export interface DeployManifestSharedRuntime {
  kind: SharedRuntimeKind;
  /** The runtime's name. */
  name: string;
  /** The access set of the Lambda; for `pooled`, that of all its tasks together. */
  accessSetHash: string;
  /** The tasks in this Lambda, sorted; never empty. */
  readonly tasks: readonly string[];
  memoryMb: number;
  timeoutSeconds: number;
}

export type DeployManifestRuntime = DeployManifestDedicatedRuntime | DeployManifestSharedRuntime;

/**
 * The function entry the manifest carried while every task was a Cloud API.
 */
export type DeployManifestFunction = DeployManifestTask;

/**
 * The deploy manifest. The `2026-12-23` version carries the `runtimes`
 * the tasks run in and each task's `environmentDelivery` beside everything
 * of `2026-12-22`. The `2026-12-22` version carries the `feeds` beside
 * everything of `2026-12-21`, a task's permissions may name a feed (kind
 * `feed`), and a project with a feed holds one task of the kind `feed-gate`.
 * The `2026-12-21` version carries the `files`, the
 * file stores the project declares, beside everything of `2026-12-20`, and
 * a task's permissions may name a file store (kind `files`). The
 * `2026-12-20` version carries the `ledgers`
 * beside everything of `2026-12-19`, and a task's permissions may name a
 * ledger. The `2026-12-19` version carries the `charts` beside
 * everything of `2026-12-18`, and a task's permissions may name a chart. The
 * `2026-12-18` version carries every store's `sortKey` and `indexes` beside
 * everything of `2026-12-17`. The `2026-12-17` version carries a `tasks` list where
 * every entry names its `kind`, its `triggers` (an `http-api` route, or
 * `schedule` and `event` triggers under their ids), its `permissions` and
 * its `auth`, beside the `stores` (without access modes) and the `userPools`
 * each with its `identityProviders` and `oauthCallbackPath`.
 * The platform also reads the older versions, whose `functions` it reads as
 * API tasks reached over HTTP, as long as they declare no store.
 */
export interface DeployManifest {
  apiVersion: '2026-12-23';
  readonly tasks: readonly DeployManifestTask[];
  /** Where the tasks run, sorted by the name of the first task; every task is in exactly one entry. */
  readonly runtimes: readonly DeployManifestRuntime[];
  /** The store list of the descriptor without `exportComplete`, an array that may be empty. */
  readonly stores: readonly DeployManifestStore[];
  /** The charts of accounts the project declares, sorted by name; an array that may be empty. */
  readonly charts: readonly DeployManifestChart[];
  /** The ledgers the project declares, sorted by name; an array that may be empty. */
  readonly ledgers: readonly DeployManifestLedger[];
  /** The file stores the project declares, sorted by name; an array that may be empty. */
  readonly files: readonly DeployManifestFileStore[];
  /** The feeds the project declares, sorted by name; an array that may be empty. */
  readonly feeds: readonly DeployManifestFeed[];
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
  /** The feeds the project declares; absent means none. */
  feeds?: readonly CloudFeedDescriptor[];
  /** The user pools the project declares. */
  userPools: readonly CloudUserPoolDescriptor[];
  /** Each task's kind, triggers, grants, auth rule, environment entries and runtime, by task name. */
  tasks: readonly (CloudTaskDescriptor | CloudFeedGateDescriptor)[];
  /** The names of the tasks that keep receiving the whole site's configuration. */
  tasksWithSiteEnvironment: ReadonlySet<string>;
  /** The Lambdas the tasks of shared runtimes run in; absent means none. */
  sharedLambdas?: readonly PlannedSharedLambda[];
}

export interface UploadDeployArtifactsResult {
  manifestEtag: string;
}

export interface IDeployBucketUploader {
  upload(input: UploadDeployArtifactsInput): Promise<UploadDeployArtifactsResult>;
}
