import type { AgentChatDefinition } from '@/sdk/domain/entities/agent-definition';
import type { AgentStepDefinition } from '@/sdk/domain/entities/agent-step-definition';
import type { AGENT_TASK_KIND } from '@/sdk/domain/entities/agent-task-name';
import type { WaldeAgentVoice } from '@/sdk/domain/entities/agent-voice';
import type { AgentToolSource, ComposedAgentNote } from '@/sdk/domain/entities/composed-agent';
import type { SkillDefinition } from '@/sdk/domain/entities/skill-definition';
import type { ToolDefinition } from '@/sdk/domain/entities/tool-definition';
import type { ConnectorDefinition, ConnectorToolDefinition } from '@/sdk/domain/entities/connector-definition';
import type { AgentConversation } from '@/sdk/domain/entities/resolve-run-channel';
import type { ConnectorEntry } from '@/sdk/domain/entities/connector-use';
import type { WaldeNoteRecipient } from '@/sdk/domain/entities/inbox';
import type { AgentModelNeed } from '@/sdk/domain/entities/model-capability';
import type { CloudApiAuthRule } from '@/sdk/domain/entities/cloud-api-auth-rule';
import type { CloudApiEnvironmentDeclaration } from '@/sdk/domain/entities/environment';
import type { FeedCheck } from '@/sdk/domain/entities/feed-definition';
import type { FEED_GATE_TASK_KIND } from '@/sdk/domain/entities/feed-gate';
import type { WaldePermissionEntry } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { SiteUserPoolAttribute, SiteUserPoolGroup } from '@/sdk/domain/entities/site-user-pool';
import type { StoreSchemaManifest } from '@/sdk/domain/entities/store-schema-export';
import type { WaldeScheduleSpec } from '@/sdk/domain/entities/schedule-spec';
import type { ContainerSize } from '@/sdk/domain/entities/container-runtime-rule';
import type { ContainerPoolSettings } from '@/sdk/domain/entities/container-pool-group';
import type { SharedRuntimeKind } from '@/sdk/domain/entities/shared-lambda';
import type { TaskKind } from '@/sdk/domain/entities/task-context';
import type { WaldeIdentityProviderSpec } from '@/sdk/domain/entities/identity-provider';
import type { WaldeUserPoolMfa, WaldeUserPoolPasswordPolicy } from '@/sdk/domain/entities/user-pool';
import type { CompiledWorkflow } from '@/sdk/domain/entities/workflow/compiled-workflow';
import type { WORKFLOW_UPGRADE_TASK_KIND } from '@/sdk/domain/entities/workflow/workflow-upgrade-task';
import type { WorkflowSource } from '@/sdk/domain/entities/workflow/workflow-source';
import type { WhatsAppTemplateContent } from '@/sdk/domain/entities/whatsapp-template-rules';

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
 * One store as the child process reports it. An SDK older than sort keys and
 * indexes sends neither.
 */
export interface RawCloudStoreDescriptor extends Omit<CloudStoreDescriptor, 'sortKey' | 'indexes'> {
  sortKey?: string;
  indexes?: readonly CloudStoreIndexDescriptor[];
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
 * One tool of the descriptor: its `ToolDefinition` as plain data, with the
 * file and the class an agent's bundle imports in place of the class itself.
 */
export interface CloudToolDescriptor extends Omit<ToolDefinition, 'toolClass' | 'needs'> {
  /** Absent from an SDK older than the member, whose tools need nothing. */
  readonly needs?: ToolDefinition['needs'];
  /** The tool file, as an absolute path. */
  readonly filePath: string;
  /** The name the file exports the class under. */
  readonly className: string;
}

/**
 * One skill of the descriptor: its `SkillDefinition` as plain data, with the
 * file and the class in place of the class itself. The texts are whole: no
 * later step reads the disk for them.
 */
export interface CloudSkillDescriptor extends Omit<SkillDefinition, 'skillClass'> {
  /** The skill file, as an absolute path. */
  readonly filePath: string;
  /** The name the file exports the class under. */
  readonly className: string;
}

/** One tool of a connector, with the runtime it runs in, complete. */
export type CloudConnectorToolDescriptor = Omit<ConnectorToolDefinition, 'runtime'> & { readonly runtime: CloudTaskRuntimeDescriptor };

/**
 * One connector of the project. Its `tools` are also in the descriptor's
 * `tasks`, by `taskName`.
 */
export interface CloudConnectorDescriptor extends Omit<ConnectorDefinition, 'connectorClass' | 'tools'> {
  /** The connector file, as an absolute path. */
  readonly filePath: string;
  /** The name the file exports the class under. */
  readonly className: string;
  readonly tools: readonly CloudConnectorToolDescriptor[];
}

/**
 * One agent of the descriptor as plain data: what it is, and what it has when
 * it runs, composed from its own list and its skills.
 */
export interface CloudAgentDescriptor {
  /** The name of the agent's file. */
  readonly name: string;
  readonly instructions: string;
  /** Its tools under the names the model sees, each with the place it came from. */
  readonly tools: readonly { readonly toolName: string; readonly source: AgentToolSource }[];
  /** Who receives its notes, and the place that says so; null for an agent that leaves none. */
  readonly note: ComposedAgentNote | null;
  /** The names of its skills. */
  readonly skills: readonly string[];
  /** The grants of every tool, merged and sorted. */
  readonly permissions: readonly CloudApiPermission[];
  /** The tools of connectors that every run of it may call. */
  readonly connectors: readonly ConnectorEntry[];
  /**
   * What it needs of its model. Absent when it needs nothing, and from an
   * SDK older than the member.
   */
  readonly modelNeeds?: readonly AgentModelNeed[];
  /** The agent file, as an absolute path. */
  readonly filePath: string;
  /** The name the file exports the class under. */
  readonly className: string;
}

/** One profile of the descriptor as plain data. */
export interface CloudAgentProfileDescriptor {
  /** The name of the profile's file. */
  readonly name: string;
  /** The name of the agent it runs. */
  readonly agent: string;
  readonly model: string;
  readonly runtime: CloudJobRuntimeDescriptor;
  /** Null for a profile that offers no chat. */
  readonly chat: AgentChatDefinition | null;
  /** As declared, without the defaults. Absent when the profile declares none, and from an SDK older than the member. */
  readonly voice?: WaldeAgentVoice;
  /** The profile file, as an absolute path. */
  readonly filePath: string;
  /** The name the file exports the class under. */
  readonly className: string;
}

/** An input to read with the schema of an agent step, which only the project's code can run. */
export interface CloudAgentStepInput {
  /** The name of the step's file. */
  readonly step: string;
  readonly input: unknown;
}

/** What an agent step makes of an input: the message its run would start with, or what is wrong. */
export type CloudAgentStepInputCheck =
  | { readonly kind: 'valid'; readonly firstMessage: string }
  /** `<field path> (<message>)`, joined by semicolons. */
  | { readonly kind: 'invalid'; readonly text: string };

/** One agent step of the descriptor as plain data, with everything its agent has when it runs for the step. */
export interface CloudAgentStepDescriptor extends Omit<AgentStepDefinition, 'stepClass' | 'tools' | 'notes' | 'fileViewing' | 'connectors'> {
  /** The tools of the agent and those of the step, each with the place it came from. */
  readonly tools: CloudAgentDescriptor['tools'];
  /** As in `CloudAgentDescriptor`, for the runs of the step. */
  readonly note: ComposedAgentNote | null;
  /** The grants of every tool, merged and sorted. */
  readonly permissions: readonly CloudApiPermission[];
  /** The tools of connectors that a run of the step may call: the agent's and the step's own. */
  readonly connectors: readonly ConnectorEntry[];
  /** How the agent talks with a person when it runs for the step; null when it does not. */
  readonly conversation: AgentConversation | null;
  /**
   * What its agent needs of the model, with what the step adds. Absent when it needs nothing, and from an
   * SDK older than the member.
   */
  readonly modelNeeds?: readonly AgentModelNeed[];
  /** The step file, as an absolute path. */
  readonly filePath: string;
  /** The name the file exports the class under. */
  readonly className: string;
  /** Present on the step that the run's `agentStepInput` names. */
  readonly inputCheck?: CloudAgentStepInputCheck;
}

/** One callback step or human step as the child process answers it: the task that asks, by `send` or `ask`. The descriptor holds it among the other tasks. */
export interface CloudWaitingStepDescriptor {
  readonly task: CloudTaskDescriptor;
  /** The step file, as an absolute path. */
  readonly filePath: string;
}

/** A folder of the skills directory and every file inside, as absolute paths. */
export interface CloudSkillFolder {
  readonly path: string;
  readonly filePaths: readonly string[];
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
 * One feed of the descriptor and the deploy manifest: its name, its
 * normalized rule, whether it has parameters, and how it declares
 * `authorize`. The grants `authorize` uses stay on the descriptor: the
 * manifest carries them on the gate task, merged with every other feed's.
 */
export interface CloudFeedDescriptor {
  readonly name: string;
  readonly auth: CloudApiAuthRule;
  readonly parameters: boolean;
  readonly check: FeedCheck;
  readonly permissions: readonly CloudApiPermission[];
}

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
      /** What follows `/_walde/api/` in the URL of an `http-api` trigger: the path the API declares, or the task's name. */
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
 * The runtime of a task, complete: the push fills the options the author
 * left out, so every reader sees the settings the task gets.
 */
export type CloudTaskRuntimeDescriptor = CloudDedicatedRuntimeDescriptor | CloudSharedRuntimeDescriptor | CloudJobRuntimeDescriptor | CloudContainerPoolRuntimeDescriptor;

export interface CloudDedicatedRuntimeDescriptor {
  readonly kind: 'dedicated';
  readonly memoryMb: number;
  readonly timeoutSeconds: number;
}

/** A container of its own for each run. */
export interface CloudJobRuntimeDescriptor {
  readonly kind: 'job';
  readonly size: ContainerSize;
  readonly timeoutSeconds: number;
  readonly diskGb: number;
}

/** Containers that several runs share, of the tasks that name the pool and declare the same access. */
export interface CloudContainerPoolRuntimeDescriptor extends ContainerPoolSettings {
  readonly kind: 'container-pool';
  /** The pool's name. */
  readonly name: string;
}

/** A runtime several tasks name, and whose Lambdas they share. */
export interface CloudSharedRuntimeDescriptor {
  readonly kind: SharedRuntimeKind;
  readonly name: string;
  readonly memoryMb: number;
  readonly timeoutSeconds: number;
}

/**
 * One task of the descriptor: its name, its kind, the trigger descriptors it
 * declares, the merged permissions it declares (sorted by kind, then name),
 * its normalized `auth` rule, the environment entries it declares (sorted
 * by name), the runtime it runs in, and whether it can run as a step.
 */
export interface CloudTaskDescriptor {
  readonly name: string;
  readonly kind: TaskKind;
  readonly triggers: readonly CloudTaskTriggerDescriptor[];
  /** The path an API declares, absent when its name is its path. It stays on the descriptor: the manifest carries the effective path as `routeName`. */
  readonly declaredPath?: string;
  readonly permissions: readonly CloudApiPermission[];
  readonly auth: CloudApiAuthRule;
  readonly environment?: readonly CloudApiEnvironmentDeclaration[];
  readonly runtime: CloudTaskRuntimeDescriptor;
  /**
   * The version of the step messages that the task's bundle understands, null
   * for a task without an `outputSchema`. The project's own SDK reports it,
   * because its runtime is the one in the bundle; one that predates steps
   * reports nothing.
   */
  readonly stepContract?: string | null;
}

/**
 * One task as the child process reports it. The project's own SDK reads the
 * task, and an SDK older than task runtimes sends no `runtime`.
 */
export interface RawCloudTaskDescriptor extends Omit<CloudTaskDescriptor, 'runtime'> {
  readonly runtime?: CloudTaskRuntimeDescriptor;
}

/**
 * The task the push builds from the project's feeds, beside the tasks the
 * project declares: the gate that admits their listeners.
 */
export interface CloudFeedGateDescriptor extends Omit<CloudTaskDescriptor, 'kind'> {
  readonly kind: typeof FEED_GATE_TASK_KIND;
}

/** The version classes of a workflow whose older ones have an `upgrade`, which the push bundles into a function of its own. */
export interface CloudWorkflowUpgrade {
  readonly taskName: string;
  readonly workflow: string;
  /** The versions file of the workflow, as an absolute path. */
  readonly versionsFilePath: string;
  /** The names under which that file exports the classes, the newest first. */
  readonly exportNames: readonly string[];
}

/**
 * The task the push builds from the version classes of a workflow, beside the
 * tasks the project declares: the workflow engine calls it, and nothing else.
 */
export interface CloudWorkflowUpgradeTaskDescriptor extends Omit<CloudTaskDescriptor, 'kind'> {
  readonly kind: typeof WORKFLOW_UPGRADE_TASK_KIND;
}

interface CloudAgentTaskProfile {
  readonly agent: string;
  readonly profile: string;
  readonly model: string;
  /** Who receives the notes of its runs; absent when they leave none. */
  readonly noteRecipient?: WaldeNoteRecipient;
  /** What its runs need of the model; absent when they need nothing. */
  readonly modelNeeds?: readonly AgentModelNeed[];
  /** The voice that the profile declares; absent when it declares none. */
  readonly voice?: WaldeAgentVoice;
}

/** What a task runs that is the chat of a profile. */
export interface CloudAgentChatSource extends CloudAgentTaskProfile {
  readonly source: 'chat';
  readonly chat: AgentChatDefinition;
}

/** What a task runs that is an agent step. The manifest adds the hash of the step's definition. */
export interface CloudAgentStepSource extends CloudAgentTaskProfile {
  readonly source: 'step';
  readonly step: { readonly name: string; readonly conversation: AgentConversation | null };
}

/** What an agent's task runs. */
export type CloudAgentTaskSource = CloudAgentChatSource | CloudAgentStepSource;

/** The task the push builds from a profile with a chat or from an agent step, beside the tasks the project declares. */
export interface CloudAgentTaskDescriptor extends Omit<CloudTaskDescriptor, 'kind' | 'runtime'> {
  readonly kind: typeof AGENT_TASK_KIND;
  readonly runtime: CloudJobRuntimeDescriptor;
  readonly agent: CloudAgentTaskSource;
  /** The tools of connectors that a run of the task may call. */
  readonly connectors: readonly ConnectorEntry[];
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
  /** The tools the project declares, sorted by file name. They stay on the descriptor: the manifest does not carry them. */
  readonly tools: readonly CloudToolDescriptor[];
  /** The skills the project declares, sorted by name. They stay on the descriptor, as the tools do. */
  readonly skills: readonly CloudSkillDescriptor[];
  /** The connectors the project declares, sorted by name. */
  readonly connectors: readonly CloudConnectorDescriptor[];
  /** The agents the project declares, sorted by name. */
  readonly agents: readonly CloudAgentDescriptor[];
  /** The profiles of the agents, sorted by name. Each one with a chat becomes a task. */
  readonly agentProfiles: readonly CloudAgentProfileDescriptor[];
  /** The agent steps of the project, sorted by name. Each one becomes a task, whether or not a workflow uses it. */
  readonly agentSteps: readonly CloudAgentStepDescriptor[];
  /** The feeds the project declares, sorted by name. */
  readonly feeds: readonly CloudFeedDescriptor[];
  /** The workflows the project declares, compiled and checked, sorted by name. */
  readonly workflows: readonly CompiledWorkflow[];
  /** The upgrade functions of those workflows, in the same order; a workflow without an older version class has none. */
  readonly workflowUpgrades: readonly CloudWorkflowUpgrade[];
  /** The case categories the project declares, in its order; empty without the file. */
  readonly caseCategories: readonly string[];
  /** The WhatsApp templates the project declares, sorted by name. */
  readonly whatsappTemplates: readonly CloudWhatsAppTemplateDescriptor[];
  readonly userPools: readonly CloudUserPoolDescriptor[];
  readonly tasks: readonly CloudTaskDescriptor[];
  /**
   * The tasks whose SDK, the project's own, predates the log line that names
   * the read of an undeclared entry. They keep the site's whole configuration,
   * because nothing would tell the developer of a value that is missing.
   */
  readonly tasksWithoutUndeclaredReadLog?: readonly string[];
  /**
   * The directories the project's own SDK could not read. The manifest is
   * written in a version that says nothing of what they hold.
   */
  readonly unreadDirectories?: readonly UnreadCloudDirectory[];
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

/** A WhatsApp template of `dev/cloud/src/templates`, named by its file. */
export interface CloudWhatsAppTemplateDescriptor extends WhatsAppTemplateContent {
  readonly name: string;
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
  /** The tool files to read, as absolute paths; absent or empty when the tools directory is missing. */
  toolFilePaths?: readonly string[];
  /** The skill files to read, as absolute paths; absent or empty when the skills directory is missing. */
  skillFilePaths?: readonly string[];
  /** The folders of the skills directory; absent or empty when there are none. */
  skillFolders?: readonly CloudSkillFolder[];
  /** The connector files to read, as absolute paths; absent or empty when the connectors directory is missing. */
  connectorFilePaths?: readonly string[];
  /** The files of the agents directory, agents and profiles, as absolute paths; absent or empty when it is missing. */
  agentFilePaths?: readonly string[];
  /** The files of the steps directory, as absolute paths; absent or empty when it is missing. */
  stepFilePaths?: readonly string[];
  /** An input one of the agent steps reads; the check of the agents gives it, and a push never does. */
  agentStepInput?: CloudAgentStepInput;
  /** The feed files to read, as absolute paths; absent or empty when the feeds directory is missing. */
  feedFilePaths?: readonly string[];
  /** The workflow files to read, as absolute paths; absent or empty when the workflows directory is missing. */
  workflowFilePaths?: readonly string[];
  /** The files with the version classes of the workflows, `<workflow>.versions.ts`, as absolute paths; absent or empty when there are none. */
  workflowVersionsFilePaths?: readonly string[];
  /** Every file of the cases directory, as absolute paths; absent or empty when it is missing. */
  caseCategoriesFilePaths?: readonly string[];
  /** The WhatsApp template files to read, as absolute paths; absent or empty when the templates directory is missing. */
  whatsappTemplateFilePaths?: readonly string[];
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

/** A directory of the cloud package an older project SDK has no reader for. */
export type UnreadCloudDirectory = 'tools' | 'skills' | 'feeds' | 'agents' | 'steps' | 'connectors' | 'workflows' | 'cases' | 'templates';

/**
 * What the child process reports. The project's installed SDK writes it, and
 * that SDK can be older than the push: a member added to it, or to an entry
 * of its lists, is optional here, and `ReadCloudDescriptor` completes it.
 */
export interface CloudDescriptorRunOutput {
  stores: RawCloudStoreDescriptor[];
  /** The charts read; a runner that predates charts may omit the list. */
  charts?: CloudChartDescriptor[];
  /** The ledgers read; a runner that predates ledgers may omit the list. */
  ledgers?: CloudLedgerDescriptor[];
  /** The file stores read; a runner that predates file stores may omit the list. */
  files?: CloudFilesDescriptor[];
  /** The tools read; a runner that predates tools may omit the list. */
  tools?: CloudToolDescriptor[];
  /** The skills read; a runner that predates skills may omit the list. */
  skills?: CloudSkillDescriptor[];
  /** The connectors read; a runner that predates connectors may omit the list. */
  connectors?: CloudConnectorDescriptor[];
  /** The agents read; a runner that predates agents may omit the list. */
  agents?: CloudAgentDescriptor[];
  /** The profiles read; a runner that predates agents may omit the list. */
  agentProfiles?: CloudAgentProfileDescriptor[];
  /** The agent steps read; a runner that predates them may omit the list. */
  agentSteps?: CloudAgentStepDescriptor[];
  /**
   * The directories the project has and its installed SDK cannot read, so the
   * run left them out; absent or empty when it read every one.
   */
  unreadDirectories?: readonly UnreadCloudDirectory[];
  /** The feeds read; a runner that predates feeds may omit the list. */
  feeds?: CloudFeedDescriptor[];
  /** The workflows read, not yet checked; a runner that predates workflows may omit the list. */
  workflows?: WorkflowSource[];
  /** The case categories read; a runner that predates them may omit the list. */
  caseCategories?: string[];
  /** The WhatsApp templates read; a runner that predates them may omit the list. */
  whatsappTemplates?: CloudWhatsAppTemplateDescriptor[];
  userPools: RawCloudUserPoolDescriptor[];
  tasks: RawCloudTaskDescriptor[];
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
