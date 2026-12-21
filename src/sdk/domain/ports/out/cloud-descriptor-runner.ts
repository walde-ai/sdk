import type { CloudApiAuthRule } from '@/sdk/domain/entities/cloud-api-auth-rule';
import type { CloudApiEnvironmentDeclaration } from '@/sdk/domain/entities/environment';
import type { WaldePermissionEntry } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { SiteUserPoolAttribute, SiteUserPoolGroup } from '@/sdk/domain/entities/site-user-pool';
import type { StoreSchemaManifest } from '@/sdk/domain/entities/store-schema-export';
import type { WaldeScheduleSpec } from '@/sdk/domain/entities/schedule-spec';
import type { TaskKind } from '@/sdk/domain/entities/task-context';
import type { WaldeIdentityProviderSpec } from '@/sdk/domain/entities/identity-provider';
import type { WaldeUserPoolMfa, WaldeUserPoolPasswordPolicy } from '@/sdk/domain/entities/user-pool';

/**
 * One store of the descriptor: the platform settings a store declares, the
 * exported current JSON Schema carried into the deploy manifest, and whether
 * the export was complete (which stays on the descriptor and never enters the
 * manifest).
 */
/** One index of a store as the descriptor and the manifest carry it: `sortKey` is the empty string for none. */
export interface CloudStoreIndexDescriptor {
  readonly name: string;
  readonly partitionKey: string;
  readonly sortKey: string;
}

export interface CloudStoreDescriptor {
  name: string;
  partitionKey: string;
  /** The sort key attribute, or the empty string for none. */
  sortKey: string;
  /** The store's indexes, in declaration order. */
  indexes: readonly CloudStoreIndexDescriptor[];
  terminationProtection: boolean;
  schema: StoreSchemaManifest;
  exportComplete: boolean;
}

/**
 * One chart of accounts of the descriptor and the deploy manifest: its name,
 * its termination protection, and the current version of its accounts'
 * properties exported to JSON Schema (`version` `''`, `jsonSchema` `{}` and
 * `complete` true for `ANY`).
 */
export interface CloudChartDescriptor {
  readonly name: string;
  readonly terminationProtection: boolean;
  readonly properties: {
    readonly version: string;
    readonly jsonSchema: Readonly<Record<string, unknown>>;
    readonly complete: boolean;
  };
}

/**
 * One ledger of the descriptor and the deploy manifest: its name, the name
 * of the chart of accounts it posts against, and its termination protection.
 */
export interface CloudLedgerDescriptor {
  readonly name: string;
  readonly chart: string;
  readonly terminationProtection: boolean;
}

/**
 * One file store of the descriptor and the deploy manifest: its name and
 * its four settings, `accept` as the store declares it (`['*\/*']` for
 * `WaldeFiles.ANY_CONTENT_TYPE`).
 */
export interface CloudFilesDescriptor {
  readonly name: string;
  readonly access: 'private' | 'public';
  readonly accept: readonly string[];
  readonly maxSizeBytes: number;
  readonly terminationProtection: boolean;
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
  /** The external identity providers, `[]` for a pool without federation. */
  readonly identityProviders: readonly WaldeIdentityProviderSpec[];
  /** The path on every site origin the provider sign-in returns to. */
  readonly oauthCallbackPath: string;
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
  /** The external identity providers, `[]` for a pool without federation. */
  readonly identityProviders: readonly WaldeIdentityProviderSpec[];
  /** The path on every site origin the provider sign-in returns to. */
  readonly oauthCallbackPath: string;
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

/**
 * A trigger as the descriptor and the deploy manifest of `2026-12-16` and
 * later carry
 * it: the HTTP request and its route, a schedule trigger under its id with
 * its schedule and an optional static input, or an event trigger under its
 * id with the event name it subscribes to.
 */
export type CloudTaskTriggerDescriptor =
  | {
      readonly kind: string;
      /** The route an `http-api` trigger is served at: the task's name. */
      readonly routeName?: string;
    }
  | {
      readonly kind: 'schedule';
      readonly id: string;
      readonly schedule: WaldeScheduleSpec;
      readonly input?: Record<string, unknown>;
    }
  | {
      readonly kind: 'event';
      readonly id: string;
      readonly name: string;
    };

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
  readonly charts: readonly CloudChartDescriptor[];
  readonly ledgers: readonly CloudLedgerDescriptor[];
  /** The file stores the project declares, sorted by name. */
  readonly files: readonly CloudFilesDescriptor[];
  readonly userPools: readonly CloudUserPoolDescriptor[];
  readonly tasks: readonly CloudTaskDescriptor[];
  readonly warnings: readonly string[];
  /**
   * The tasks presets contribute, each with its preset file; sorted by task
   * name. They stay on the descriptor: the manifest carries them as ordinary
   * tasks.
   */
  readonly presetApis: readonly CloudPresetApiSource[];
  /** The user pools presets contribute, each with its preset file; sorted by pool name. */
  readonly presetUserPools: readonly CloudPresetUserPoolSource[];
}

/**
 * One API a preset contributes: the task `<preset>-<key>`, built from the
 * preset file instead of a task file.
 */
export interface CloudPresetApiSource {
  /** The task name, `<preset>-<key>`. */
  readonly name: string;
  /** The preset's name: its file name. */
  readonly preset: string;
  /** The key of the preset's `apis` member. */
  readonly key: string;
  /** The name the preset file exports the preset class under. */
  readonly presetClassName: string;
  /** The preset file, as an absolute path. */
  readonly filePath: string;
}

/**
 * One user pool a preset contributes, with what the generated registries
 * need to name its class: the preset file, the preset class, whether it is
 * a `WaldeAuthPreset`, and the pool's index in the preset's `userPools`.
 */
export interface CloudPresetUserPoolSource {
  readonly pool: string;
  readonly preset: string;
  readonly presetClassName: string;
  readonly filePath: string;
  readonly auth: boolean;
  readonly index: number;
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
  /** The chart files to read, as absolute paths; absent or empty when the charts directory is missing. */
  chartFilePaths?: readonly string[];
  /** The ledger files to read, as absolute paths; absent or empty when the ledgers directory is missing. */
  ledgerFilePaths?: readonly string[];
  /** The file store files to read, as absolute paths; absent or empty when the files directory is missing. */
  fileFilePaths?: readonly string[];
  /**
   * The preset files to read, as absolute paths: every `.ts` file directly
   * under the presets directory. Empty, or absent, when it is missing.
   */
  presetFilePaths?: readonly string[];
  /**
   * The stores directory, existing or not. Its nearest ancestor that holds a
   * `package.json` is the cloud package, the working directory the
   * descriptor bundle is built in.
   */
  storesDirectoryPath: string;
}

export interface CloudDescriptorRunOutput {
  stores: CloudStoreDescriptor[];
  /** The charts read; a runner that predates charts may omit the list. */
  charts?: CloudChartDescriptor[];
  /** The ledgers read; a runner that predates ledgers may omit the list. */
  ledgers?: CloudLedgerDescriptor[];
  /** The file stores read; a runner that predates file stores may omit the list. */
  files?: CloudFilesDescriptor[];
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
  /** The file each store descriptor was read from, by store name: its store file, or the preset that contributes it. */
  storeFiles?: Record<string, string>;
  /** The APIs presets contribute. */
  presetApis?: CloudPresetApiSource[];
  /** The user pools presets contribute. */
  presetUserPools?: CloudPresetUserPoolSource[];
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
