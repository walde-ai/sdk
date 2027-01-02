import type { ConnectorEntry } from '@/sdk/domain/entities/connector-use';
import type { WaldeNoteRecipient } from '@/sdk/domain/entities/inbox';
import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';
import type { TaskKind } from '@/sdk/domain/entities/task-context';

/**
 * The code of a finished bundle. It stays outside of the memory of the push,
 * because the bundles of a large project add up to more than a small machine
 * has: whoever needs the bytes reads them, and lets go of them again.
 */
export interface BundleContents {
  /** How many bytes `read` answers. */
  readonly size: number;
  read(): Promise<Uint8Array>;
}

/**
 * The bundle of one task, with the name the task is deployed under and the
 * Lambda that runs it. Tasks of one shared Lambda have the same
 * `lambdaName`, `hash` and `bundle`: the Lambda has one bundle for all.
 */
export interface CloudTaskBundle {
  name: string;
  lambdaName: string;
  hash: string;
  bundle: BundleContents;
  /** Whether the bundle belongs to a Lambda of a shared runtime. */
  sharedLambda: boolean;
  /**
   * The project's files the task contributes bytes to the bundle from, as
   * absolute real paths, sorted. The generated entry, installed packages and the
   * SDK's own files are left out.
   */
  sourceFilePaths: readonly string[];
  /**
   * On the bundle of an agent's task, the SHA-256 of the agent bundled alone
   * with its skills' texts and the tools of connectors it allows. It changes with the agent, not with the profile.
   */
  agentDefinitionHash?: string;
  /**
   * On the bundle of an agent step's task, the SHA-256 of the step alone: its
   * goal, its two schemas and its own tools. It does not change with the profile or the agent.
   */
  stepDefinitionHash?: string;
  /** The imports that let the task start a program or a worker thread, in every file behind the bundle, installed packages included. */
  builtinImports: readonly BuiltinImport[];
}

/** The modules of Node.js that start a program or a worker thread. */
export const PROGRAM_STARTING_MODULES = Object.freeze(['child_process', 'cluster', 'worker_threads'] as const);

/** One source file that imports a module of Node.js that starts a program or a worker thread. */
export interface BuiltinImport {
  readonly module: (typeof PROGRAM_STARTING_MODULES)[number];
  /** The importing file, as an absolute real path. */
  readonly filePath: string;
  /** The package that holds the file, or the empty string for a file of the project. */
  readonly packageName: string;
}

/**
 * The name the bundle type carried while every task was a Cloud API.
 */
export type CloudApiBundle = CloudTaskBundle;

/** One task to bundle: its file, with the name and the kind the descriptor read. */
export interface BundleTaskInput {
  name: string;
  kind: TaskKind;
  /** The task file, the preset file of a preset API, or the connector file of a connector's tool. */
  filePath: string;
  /**
   * For an API a preset contributes: the preset's name and the key of its
   * `apis` member. The bundle wraps that class instead of a task file's.
   */
  presetApi?: { readonly preset: string; readonly key: string };
  /**
   * For a connector's tool: the connector's name, the tool's key and the
   * SHA-256 of the tool's definition. The bundle wraps that tool of the class.
   */
  connectorTool?: { readonly connector: string; readonly key: string; readonly definitionHash: string };
  /** The route of a task reached over HTTP. */
  routeName?: string;
}

/** A class a bundle imports: its file, and the name the file exports it under. */
export interface BundleClassFile {
  readonly filePath: string;
  readonly className: string;
}

/** A tool a bundle imports. */
export type BundleToolFile = BundleClassFile & { readonly fileName: string };

/** The agent step a bundle runs. */
export interface BundleAgentStep extends BundleClassFile {
  readonly name: string;
  readonly goal: string;
  readonly inputJsonSchema: JsonSchemaDocument;
  readonly outputJsonSchema: JsonSchemaDocument;
  /** The tools of the step alone. */
  readonly tools: readonly BundleToolFile[];
  /** The tools of connectors the step allows itself, beside those of its agent. */
  readonly connectors: readonly ConnectorEntry[];
  /** Who receives the notes of the step's own note tool; null without one. */
  readonly noteRecipient: WaldeNoteRecipient | null;
}

/** The task of one agent to bundle: the classes its entry imports and the texts it holds. */
export interface BundleAgentInput {
  readonly taskName: string;
  /** The agent, with the tools of connectors that every run of it may call. */
  readonly agent: BundleClassFile & { readonly name: string; readonly connectors: readonly ConnectorEntry[] };
  readonly profile: BundleClassFile & { readonly name: string };
  /** The tools of the agent and of its skills, each once. */
  readonly tools: readonly BundleToolFile[];
  readonly skills: readonly (BundleClassFile & { readonly name: string; readonly description: string; readonly text: string })[];
  /** The step the task runs; absent for a chat. */
  readonly step?: BundleAgentStep;
}

/** The upgrade function of a workflow to bundle: the versions file, and the names under which it exports the classes, the newest first. */
export interface BundleWorkflowUpgradeInput {
  readonly taskName: string;
  readonly workflow: string;
  readonly versionsFilePath: string;
  readonly exportNames: readonly string[];
}

export interface BundleBuilderInput {
  siteId: string;
  tasks: readonly BundleTaskInput[];
  /** The tasks of the project's agents; absent or empty when there are none. */
  agents?: readonly BundleAgentInput[];
  /** The upgrade functions of the project's workflows; absent or empty when there are none. */
  workflowUpgrades?: readonly BundleWorkflowUpgradeInput[];
  /** The connector files of the project, as absolute paths, whose code no agent's bundle holds; empty, or absent, when it has none. */
  connectorFilePaths?: readonly string[];
  /** The shared Lambdas, each with the names of its tasks; every other task gets a Lambda of its own. */
  sharedLambdas?: readonly { readonly lambdaName: string; readonly tasks: readonly string[] }[];
  /**
   * The feed files of the project, as absolute paths; empty, or absent, when
   * it holds none. With at least one, the push gets one more bundle, the
   * gate that admits the listeners of every feed, named `walde-feed-gate`.
   */
  feedFilePaths?: readonly string[];
  /**
   * The user pool files of the project, as absolute paths; empty when the
   * project declares none. Every bundle imports their classes, so the task
   * runtime verifies callers against the project's pools.
   */
  userPoolFilePaths: readonly string[];
  /**
   * The preset files of the project, as absolute paths; empty, or absent,
   * when it holds none. Every bundle imports them too, so the task runtime
   * knows the pools presets contribute.
   */
  presetFilePaths?: readonly string[];
}

export interface IBundleBuilder {
  build(input: BundleBuilderInput): Promise<CloudTaskBundle[]>;
  /** Removes the contents of every bundle built so far. None can be read after it. */
  discard(): Promise<void>;
}
