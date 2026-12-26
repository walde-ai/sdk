import type { WaldeCaseCategory } from './case/case-categories-registry';

/** A file that a step puts on its case. */
export interface NewTaskCaseFile {
  readonly name: string;
  /** Such as `application/pdf`. */
  readonly contentType: string;
  /** The contents, at most 100 MiB. A text is stored in UTF-8. */
  readonly body: Uint8Array | string;
}

/** A file of the case, with its contents. */
export interface TaskCaseFile {
  readonly id: string;
  readonly name: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly body: Uint8Array;
}

/**
 * The case of a workflow's run, as a step sees it: `this.context.case`. What
 * a step posts appears on the case when its attempt ends, also when the
 * handler throws. An attempt posts at most 20 times, 10 of them files. In a
 * task that runs outside a workflow each post is a line of the log.
 *
 * The first four methods never throw. A post that breaks a rule is dropped:
 * the log of the task has a warning, and the attempt lists it.
 */
export interface TaskCase {
  /** Leaves a text of 1 to 2,000 characters on the case. It is a `note` unless `kind` says otherwise. */
  comment(text: string, options?: { readonly kind?: 'note' | 'decision' | 'problem' }): void;
  /** Sets the title: one line of 1 to 120 characters. The last title of an attempt counts. */
  setTitle(title: string): void;
  /** Files the case under a category of `dev/cloud/src/cases/categories.ts`. The last one of an attempt counts. */
  setCategory(path: WaldeCaseCategory): void;
  /** Adds a tag, or replaces its value. The last value of each key counts. */
  setTag(key: string, value: string): void;
  /**
   * Uploads a file and answers its id, by which a later step opens it. Await
   * it: a file that is still on its way when the handler ends is not attached.
   */
  attachFile(file: NewTaskCaseFile): Promise<string>;
  /** Reads a file of the case into memory. One that this attempt attached can be opened only after the attempt. */
  openFile(id: string): Promise<TaskCaseFile>;
}
