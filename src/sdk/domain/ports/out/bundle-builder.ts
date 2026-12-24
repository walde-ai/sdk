/**
 * The bundle of one task, with the name the task is deployed under and the
 * Lambda that runs it. Tasks of one shared Lambda have the same
 * `lambdaName`, `hash` and `bundle`: the Lambda has one bundle for all.
 */
export interface CloudTaskBundle {
  name: string;
  lambdaName: string;
  hash: string;
  bundle: Uint8Array;
  /** Whether the bundle belongs to a Lambda of a shared runtime. */
  sharedLambda: boolean;
  /**
   * The project's files the task contributes bytes to the bundle from, as
   * absolute real paths, sorted. The generated entry, installed packages and the
   * SDK's own files are left out.
   */
  sourceFilePaths: readonly string[];
}

/**
 * The name the bundle type carried while every task was a Cloud API.
 */
export type CloudApiBundle = CloudTaskBundle;

/** One task to bundle: its file, with the name and the kind the descriptor read. */
export interface BundleTaskInput {
  name: string;
  kind: 'task' | 'api';
  /** The task file, or the preset file of a preset API. */
  filePath: string;
  /**
   * For an API a preset contributes: the preset's name and the key of its
   * `apis` member. The bundle wraps that class instead of a task file's.
   */
  presetApi?: { readonly preset: string; readonly key: string };
  /** The route of a task reached over HTTP. */
  routeName?: string;
}

export interface BundleBuilderInput {
  siteId: string;
  tasks: readonly BundleTaskInput[];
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
}
