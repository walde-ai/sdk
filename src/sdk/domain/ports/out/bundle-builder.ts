/** One bundle: the compiled code of one task, with the name it is deployed under and the Lambda that runs it. */
export interface CloudTaskBundle {
  name: string;
  lambdaName: string;
  hash: string;
  bundle: Uint8Array;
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
}

export interface BundleBuilderInput {
  siteId: string;
  tasks: readonly BundleTaskInput[];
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
