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
  filePath: string;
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
}

export interface IBundleBuilder {
  build(input: BundleBuilderInput): Promise<CloudTaskBundle[]>;
}
