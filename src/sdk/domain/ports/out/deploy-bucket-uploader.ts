import type { CloudApiAuthRule } from '@/sdk/domain/entities/cloud-api-auth-rule';
import type { CloudApiEnvironmentDeclaration } from '@/sdk/domain/entities/environment';
import type { ContainerSize } from '@/sdk/domain/entities/container-runtime-rule';
import type { ContainerPoolSettings, PlannedContainerPoolGroup } from '@/sdk/domain/entities/container-pool-group';
import type { PlannedSharedLambda, SharedRuntimeKind } from '@/sdk/domain/entities/shared-lambda';
import type { TaskKind } from '@/sdk/domain/entities/task-context';
import type { DeclaredLimit } from '@/sdk/domain/entities/declared-limit-rules';
import type { StoreSchemaManifest } from '@/sdk/domain/entities/store-schema-export';
import type { CompiledWorkflow } from '@/sdk/domain/entities/workflow/compiled-workflow';

import { CloudTaskBundle } from './bundle-builder';
import { DeployBucketCredentials } from './deploy-bucket-credentials-provider';
import type {
  CloudApiPermission,
  CloudChartDescriptor,
  CloudConnectorDescriptor,
  CloudFeedDescriptor,
  CloudFilesDescriptor,
  CloudLedgerDescriptor,
  CloudStoreDescriptor,
  CloudFeedGateDescriptor,
  CloudAgentTaskDescriptor,
  CloudAgentChatSource,
  CloudAgentStepSource,
  CloudTaskDescriptor,
  CloudTaskTriggerDescriptor,
  CloudUserPoolDescriptor,
  CloudWhatsAppTemplateDescriptor,
  UnreadCloudDirectory,
  CloudWorkflowUpgradeTaskDescriptor,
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

/** A task of the push: one the project declares, or one the push builds from its feeds and its agents. */
export type PushedTaskDescriptor = CloudTaskDescriptor | CloudFeedGateDescriptor | CloudAgentTaskDescriptor | CloudWorkflowUpgradeTaskDescriptor;

/** One agent of the deploy manifest: its name, and the hash its version number follows. */
export interface DeployManifestAgent {
  readonly name: string;
  readonly definitionHash: string;
}

/** What a task of an agent runs. For an agent step, `step.definitionHash` is the hash the step's version number follows. */
export type DeployManifestAgentSource = CloudAgentChatSource | (Omit<CloudAgentStepSource, 'step'> & {
  readonly step: CloudAgentStepSource['step'] & { readonly definitionHash: string };
});

/**
 * One task of the deploy manifest. The platform reads it as data: the name
 * and the Lambda identify what to deploy, `kind` and `triggers` say how the
 * task is started, `permissions` and `environment` say what it needs, and
 * `auth` says who may call an `api` task.
 */
export interface DeployManifestTask {
  name: string;
  kind: PushedTaskDescriptor['kind'];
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
  /** What a task of the kind `agent` runs; absent on every other kind. */
  readonly agent?: DeployManifestAgentSource;
  /** The tools of connectors the task's runs may call; empty on every kind but `agent`. */
  readonly connectors: readonly DeployManifestConnectorPermission[];
  /** The version of the step messages the task's bundle understands, or null when the task cannot be a step. */
  readonly stepContract: string | null;
}

/** One tool of a connector that the runs of a task may call. `limits` is empty when every call is allowed. */
export interface DeployManifestConnectorPermission {
  readonly connector: string;
  readonly tool: string;
  readonly limits: readonly DeclaredLimit[];
}

/** One tool of a connector: the task it deploys as, and the definition a run reads. */
export interface DeployManifestConnectorTool {
  readonly key: string;
  readonly task: string;
  readonly description: string;
  /** JSON Schema, draft 2020-12, of the input side. */
  readonly inputSchema: Readonly<Record<string, unknown>>;
  /** JSON Schema, draft 2020-12, of the output side. */
  readonly outputSchema: Readonly<Record<string, unknown>>;
  readonly oncePerStep: boolean;
  readonly readOnly: boolean;
  /** The SHA-256 of the definition, which the tool's bundle holds too. */
  readonly definitionHash: string;
}

/** One connector of the deploy manifest, with the text of its `SKILL.md`. */
export interface DeployManifestConnector {
  readonly name: string;
  readonly description: string;
  readonly instructions: string;
  readonly tools: readonly DeployManifestConnectorTool[];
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

/** The runtime of a job: a container of its own for each run. Its task has an empty list of triggers. */
export interface DeployManifestJobRuntime {
  kind: 'job';
  readonly tasks: readonly [string];
  size: ContainerSize;
  /** At least 1. */
  timeoutSeconds: number;
  /** 20 to 200. */
  diskGb: number;
}

/**
 * One group of a container pool: the tasks that name it and declare the same
 * access. Each task keeps its own bundle. The platform computes the access
 * set of each task again and refuses an entry that does not match.
 */
export interface DeployManifestContainerPoolRuntime extends ContainerPoolSettings {
  kind: 'container-pool';
  /** The pool's name; its groups repeat it with the same settings. */
  name: string;
  accessSetHash: string;
  /** The tasks of the group, sorted; never empty. */
  readonly tasks: readonly string[];
}

export type DeployManifestRuntime =
  | DeployManifestDedicatedRuntime
  | DeployManifestSharedRuntime
  | DeployManifestJobRuntime
  | DeployManifestContainerPoolRuntime;

/**
 * The function entry the manifest carried while every task was a Cloud API.
 */
export type DeployManifestFunction = DeployManifestTask;

/** The manifest version the push writes. Its date is written here alone. */
export const DEPLOY_MANIFEST_API_VERSION = '2027-01-12';

/**
 * The version of a push whose agents need something of their model, when the
 * SDK installed in the project cannot read the WhatsApp templates: the oldest
 * version that carries the needs. A push from an SDK that reads every
 * directory writes `DEPLOY_MANIFEST_API_VERSION` instead, which carries them
 * too. Its date is written here alone.
 */
export const MODEL_NEEDS_MANIFEST_API_VERSION = '2027-01-11';

/** The versions a push writes: the two above, and the last one before each kind of resource a project's SDK may not know. */
export type DeployManifestApiVersion = typeof DEPLOY_MANIFEST_API_VERSION | typeof MODEL_NEEDS_MANIFEST_API_VERSION | '2027-01-10' | '2026-12-30' | '2026-12-27' | '2026-12-26' | '2026-12-24' | '2026-12-23' | '2026-12-21';

/**
 * The deploy manifest. The `DEPLOY_MANIFEST_API_VERSION` version carries the
 * `whatsappTemplates`. The version of `MODEL_NEEDS_MANIFEST_API_VERSION` adds `modelNeeds` to the
 * member `agent` of a task. The `2027-01-10` version adds the task kind `human`.
 * The `2027-01-09` version adds the task kind `workflow-upgrade`. The `2027-01-07` version adds definitions of
 * `2027-01-05`, whose steps may wait for a time. The `2027-01-05` version adds
 * the runtime kind `container-pool`. The `2027-01-04` version adds the task kind `callback`
 * and definitions of `2027-01-03`. The `2027-01-03` version carries the `noteRecipient` in
 * the member `agent` of a task and, in the `step` of that member, how its agent
 * talks with a person. The `2027-01-01` version carries entries in the
 * `connectors` of a task of the kind `agent`. The `2026-12-31` version adds the
 * `source` `step` to the member `agent` of a task. The `2026-12-30` version carries each task's
 * `stepContract`. The `2026-12-28` version carries the
 * `caseCategories`. The `2026-12-27` version carries the `agents`
 * whose tasks it deploys, and the task kind `agent` with the member `agent`. The
 * `2026-12-26` version adds the runtime kind `job`, whose task may have no
 * trigger. The `2026-12-25` version carries the `connectors` with their tools,
 * the task kind `connector-tool` and each task's `connectors`. The `2026-12-24` version carries the `workflows`
 * beside everything of `2026-12-23`, and a plain task that is a step of one
 * may have no trigger. The `2026-12-23` version carries the `runtimes`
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
  apiVersion: DeployManifestApiVersion;
  readonly tasks: readonly DeployManifestTask[];
  /** Every agent a task of the push runs, sorted by name; an array that may be empty. */
  readonly agents: readonly DeployManifestAgent[];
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
  /** The connectors the project declares, sorted by name; an array that may be empty. */
  readonly connectors: readonly DeployManifestConnector[];
  /** The feeds the project declares, sorted by name; an array that may be empty. */
  readonly feeds: readonly DeployManifestFeed[];
  /** The user pools the project declares, an array that may be empty. */
  readonly userPools: readonly DeployManifestUserPool[];
  /** The workflows the project declares, sorted by name; an array that may be empty. */
  readonly workflows: readonly CompiledWorkflow[];
  /** The paths the project files its cases under, in its order; an array that may be empty. */
  readonly caseCategories: readonly string[];
  /** The WhatsApp templates the project declares, sorted by name; an array that may be empty. */
  readonly whatsappTemplates: readonly CloudWhatsAppTemplateDescriptor[];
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
  /** The connectors the project declares; absent means none. */
  connectors?: readonly CloudConnectorDescriptor[];
  /** The feeds the project declares; absent means none. */
  feeds?: readonly CloudFeedDescriptor[];
  /** The user pools the project declares. */
  userPools: readonly CloudUserPoolDescriptor[];
  /** Each task's kind, triggers, grants, auth rule, environment entries and runtime, by task name. */
  tasks: readonly PushedTaskDescriptor[];
  /** The workflows the project declares, compiled; absent means none. */
  workflows?: readonly CompiledWorkflow[];
  /** The case categories the project declares, in its order. Always given: an empty list takes away those the site has. */
  caseCategories: readonly string[];
  /** The WhatsApp templates the project declares; absent means none. */
  whatsappTemplates?: readonly CloudWhatsAppTemplateDescriptor[];
  /** The directories the project's SDK could not read; absent means none. The manifest's version says nothing of what they hold. */
  unreadDirectories?: readonly UnreadCloudDirectory[];
  /** The names of the tasks that keep receiving the whole site's configuration. */
  tasksWithSiteEnvironment: ReadonlySet<string>;
  /** The Lambdas the tasks of shared runtimes run in; absent means none. */
  sharedLambdas?: readonly PlannedSharedLambda[];
  /** The groups of the container pools; absent means none. */
  containerPools?: readonly PlannedContainerPoolGroup[];
  /**
   * Set for a project's first deploy: every object is written only where
   * nobody pushed one, and the upload throws a `WaldeNewerContentKeptError` at
   * the first one that somebody did.
   */
  firstDeploy?: FirstDeployCloudCode;
}

/** What a project's first deploy says about the cloud code it brings. */
export interface FirstDeployCloudCode {
  /**
   * Whether the cloud code is the platform's own starter, which a later first
   * deploy on the site may replace. False for a commit that somebody pushed
   * before the first deploy ran.
   */
  readonly isStarter: boolean;
}

export interface UploadDeployArtifactsResult {
  manifestEtag: string;
}

export interface IDeployBucketUploader {
  upload(input: UploadDeployArtifactsInput): Promise<UploadDeployArtifactsResult>;
}
