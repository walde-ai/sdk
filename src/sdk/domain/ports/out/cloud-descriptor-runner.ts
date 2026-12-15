import type { CloudApiAuthRule } from '@/sdk/domain/entities/cloud-api-auth-rule';
import type { CloudApiEnvironmentDeclaration } from '@/sdk/domain/entities/environment';
import type { WaldePermissionEntry } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { SiteUserPoolAttribute, SiteUserPoolGroup } from '@/sdk/domain/entities/site-user-pool';
import type { StoreSchemaManifest } from '@/sdk/domain/entities/store-schema-export';
import type { TaskKind } from '@/sdk/domain/entities/task-context';
import type { WaldeUserPoolMfa, WaldeUserPoolPasswordPolicy } from '@/sdk/domain/entities/user-pool';

/**
 * One store of the descriptor: the platform settings a store declares, the
 * exported current JSON Schema carried into the deploy manifest, and whether
 * the export was complete (which stays on the descriptor and never enters the
 * manifest).
 */
export interface CloudStoreDescriptor {
  name: string;
  partitionKey: string;
  terminationProtection: boolean;
  schema: StoreSchemaManifest;
  exportComplete: boolean;
}

/**
 * One user pool as read from its module inside the child process before the
 * project-wide default pool rule resolves `default`.
 */
export interface RawCloudUserPoolDescriptor {
  readonly name: string;
  readonly declaredDefault: boolean;
  readonly selfSignUp: boolean;
  readonly groups: readonly SiteUserPoolGroup[];
  readonly attributes: readonly SiteUserPoolAttribute[];
  readonly passwordPolicy: WaldeUserPoolPasswordPolicy;
  readonly mfa: WaldeUserPoolMfa;
  readonly terminationProtection: boolean;
}

/**
 * One user pool of the resolved descriptor, ready for the deploy manifest.
 */
export interface CloudUserPoolDescriptor {
  readonly name: string;
  readonly default: boolean;
  readonly selfSignUp: boolean;
  readonly groups: readonly SiteUserPoolGroup[];
  readonly attributes: readonly SiteUserPoolAttribute[];
  readonly passwordPolicy: WaldeUserPoolPasswordPolicy;
  readonly mfa: WaldeUserPoolMfa;
  readonly terminationProtection: boolean;
}

/**
 * One merged permission entry a task declares (`kind`, `name`, `capabilities`).
 */
export type CloudApiPermission = WaldePermissionEntry;

/**
 * Where a task file was read from: the canonical tasks directory, or the
 * legacy APIs directory.
 */
export type TaskSourceKind = 'tasks' | 'apis';

/** One task file of the push, with the directory kind it was read from. */
export interface CloudTaskSourceFile {
  readonly filePath: string;
  readonly sourceKind: TaskSourceKind;
}

/** A trigger as the descriptor and the deploy manifest carry it. */
export interface CloudTaskTriggerDescriptor {
  readonly kind: string;
  /** The route an `http-api` trigger is served at: the task's name. */
  readonly routeName?: string;
}

/**
 * One task of the descriptor: its name, its kind, the trigger descriptors it
 * declares, the merged permissions it declares (sorted by kind, then name),
 * its normalized `auth` rule, and the environment entries it declares
 * (sorted by name).
 */
export interface CloudTaskDescriptor {
  readonly name: string;
  readonly kind: TaskKind;
  readonly triggers: readonly CloudTaskTriggerDescriptor[];
  readonly permissions: readonly CloudApiPermission[];
  readonly auth: CloudApiAuthRule;
  readonly environment?: readonly CloudApiEnvironmentDeclaration[];
}

/**
 * The name the task descriptor carried while every task was a Cloud API.
 */
export type CloudApiDescriptor = CloudTaskDescriptor;

/**
 * The descriptor of one push: what the project's modules declare, every list
 * sorted by name. The push hands it to the uploader, which writes it into the
 * deploy manifest.
 */
export interface CloudDescriptor {
  readonly stores: readonly CloudStoreDescriptor[];
  readonly userPools: readonly CloudUserPoolDescriptor[];
  readonly tasks: readonly CloudTaskDescriptor[];
  readonly warnings: readonly string[];
}

/**
 * A file that failed to load or broke a rule of the authoring surface. The
 * push refuses the descriptor and fails with the message, which names the
 * file.
 */
export interface CloudDescriptorFailure {
  file: string;
  message: string;
}

export interface CloudDescriptorRunInput {
  /** The task files to read, as absolute paths, each with its directory kind. */
  taskFilePaths: readonly CloudTaskSourceFile[];
  /** The store files to read, as absolute paths; empty when the stores directory is missing. */
  storeFilePaths: readonly string[];
  /** The user pool files to read, as absolute paths; empty when the user-pools directory is missing. */
  userPoolFilePaths: readonly string[];
  /**
   * The stores directory, existing or not. Its nearest ancestor that holds a
   * `package.json` is the cloud package, the working directory the
   * descriptor bundle is built in.
   */
  storesDirectoryPath: string;
}

export interface CloudDescriptorRunOutput {
  stores: CloudStoreDescriptor[];
  userPools: RawCloudUserPoolDescriptor[];
  tasks: CloudTaskDescriptor[];
  /**
   * The file each task descriptor was read from, by task name, so a refusal
   * of the descriptor can name the task's file.
   */
  taskFiles: Record<string, string>;
  /**
   * The file each user pool descriptor was read from, by pool name, so a
   * refusal of the default pool rule can name every pool file.
   */
  userPoolFiles: Record<string, string>;
  failures: CloudDescriptorFailure[];
}

/**
 * The port the push reads a project's store, user pool and task declarations
 * through. Evaluating the project's modules runs user code, so the adapter
 * isolates it: the implementation bundles a generated entry and runs it in a
 * child process with a bounded lifetime.
 */
export interface ICloudDescriptorRunner {
  run(input: CloudDescriptorRunInput): Promise<CloudDescriptorRunOutput>;
}
