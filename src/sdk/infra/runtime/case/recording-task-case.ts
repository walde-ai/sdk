import { createHash } from 'node:crypto';

import type { CollectedCasePosts, DroppedStepPost, StepPost } from '@/sdk/domain/entities/case/step-post';
import type { WaldeCaseCategory } from '@/sdk/domain/entities/case/case-categories-registry';
import type { NewTaskCaseFile, TaskCase, TaskCaseFile } from '@/sdk/domain/entities/task-case';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import { WaldeCaseError } from '@/sdk/domain/errors';
import type { IStepCaseFiles, StepCaseFileUpload, UploadedStepCaseFile } from '@/sdk/domain/ports/out/step-case-files';

import { CasePostCollector, checkedUpload } from './case-post-collector';
import { LogOnlyCase } from './log-only-case';
import { StepCase } from './step-case';
import type { TaskCaseRun } from './task-case-run';

export interface RecordingTaskCaseParams {
  /** Receives the lines of what a test posts itself, outside `invokeTask`. */
  readonly logger: ITaskLogger;
  /** Whether the context is that of a step. Every other task has no case: its posts are lines of the log, and it opens no file. */
  readonly isStep: boolean;
}

/**
 * The case of a test, `step.context.case`. It applies the rules of the
 * runtime, keeps files in memory, and a test reads back what was posted.
 */
export class RecordingTaskCase implements TaskCase {
  readonly #isStep: boolean;
  /** One for each run, so that a later run has its own places. */
  readonly #collectors: CasePostCollector[] = [];
  /** The files on the case, by id. */
  readonly #files = new Map<string, TaskCaseFile>();
  /** For a handler that a test calls without `invokeTask`. */
  readonly #direct: TaskCase;

  constructor({ logger, isStep }: RecordingTaskCaseParams) {
    this.#isStep = isStep;
    this.#direct = this.openRun(logger).taskCase;
  }

  /** What was posted, in order. The posts of a second run follow those of the first. */
  get posts(): readonly StepPost[] {
    return this.#collectors.flatMap((collector) => collector.collected().posts);
  }

  /** The posts that broke a rule, at most 20 of a run. */
  get dropped(): readonly DroppedStepPost[] {
    return this.#collectors.flatMap((collector) => collector.collected().droppedPosts);
  }

  /** Puts a file on the case, as an earlier step or a person did, and answers its id for `openFile`. */
  addFile(file: NewTaskCaseFile): string {
    const { name, contentType, sizeBytes, sha256, body } = checkedUpload(file);
    // Its number keeps it apart from the same file that the task attaches.
    const id = idOf([String(this.#files.size), name, contentType, sha256]);
    this.#files.set(id, { id, name, contentType, sizeBytes, body: body.slice() });
    return id;
  }

  comment(text: string, options?: { readonly kind?: 'note' | 'decision' | 'problem' }): void {
    this.#direct.comment(text, options);
  }

  setTitle(title: string): void {
    this.#direct.setTitle(title);
  }

  setCategory(path: WaldeCaseCategory): void {
    this.#direct.setCategory(path);
  }

  setTag(key: string, value: string): void {
    this.#direct.setTag(key, value);
  }

  attachFile(file: NewTaskCaseFile): Promise<string> {
    return this.#direct.attachFile(file);
  }

  openFile(id: string): Promise<TaskCaseFile> {
    return this.#direct.openFile(id);
  }

  /** Opens the case for one run, as the runtime does. `invokeTask` calls it. */
  openRun(logger: ITaskLogger): TaskCaseRun {
    const collector = new CasePostCollector(logger);
    this.#collectors.push(collector);
    if (!this.#isStep) {
      return { taskCase: new LogOnlyCase({ collector, logger }), close: () => collector.close() };
    }
    const files = new RecordedRunFiles(this.#files);
    return {
      taskCase: new StepCase({ collector, files }),
      close: () => {
        const collected = collector.close();
        files.putOnCase(collected);
        return collected;
      },
    };
  }
}

/** The files that one run sees. What it uploads is on the case only when the run has ended, as on the platform. */
class RecordedRunFiles implements IStepCaseFiles {
  private readonly uploaded = new Map<string, TaskCaseFile>();

  constructor(private readonly onCase: Map<string, TaskCaseFile>) {}

  async upload({ name, contentType, sizeBytes, sha256, body }: StepCaseFileUpload): Promise<UploadedStepCaseFile> {
    const id = idOf([name, contentType, sha256]);
    if (this.onCase.has(id)) {
      return { kind: 'attached', fileId: id };
    }
    this.uploaded.set(id, { id, name, contentType, sizeBytes, body: body.slice() });
    return { kind: 'uploaded', fileId: id };
  }

  async open(fileId: string): Promise<TaskCaseFile> {
    const file = this.onCase.get(fileId);
    if (file === undefined) {
      throw new WaldeCaseError('file-not-found', `This case has no file "${fileId}".`);
    }
    return { ...file, body: file.body.slice() };
  }

  putOnCase({ posts }: CollectedCasePosts): void {
    for (const post of posts) {
      const file = post.kind === 'file' ? this.uploaded.get(post.fileId) : undefined;
      if (file !== undefined) {
        this.onCase.set(file.id, file);
      }
    }
  }
}

/** As long as the id of a file on the platform. */
function idOf(parts: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
}
