import type { WaldeCaseCategory } from '@/sdk/domain/entities/case/case-categories-registry';
import type { StepPostDraft } from '@/sdk/domain/entities/case/step-post-rules';
import type { NewTaskCaseFile, TaskCase, TaskCaseFile } from '@/sdk/domain/entities/task-case';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import { WaldeUsageError } from '@/sdk/domain/errors';

import type { CasePostCollector } from './case-post-collector';

export interface LogOnlyCaseDependencies {
  readonly collector: CasePostCollector;
  readonly logger: ITaskLogger;
}

/**
 * The case of a task that runs outside a workflow, which has none. Each post
 * is a line of the log. The rules of a step apply, so that a mistake shows
 * before the task becomes one.
 */
export class LogOnlyCase implements TaskCase {
  readonly #deps: LogOnlyCaseDependencies;

  constructor(deps: LogOnlyCaseDependencies) {
    this.#deps = deps;
  }

  comment(text: string, options?: { readonly kind?: 'note' | 'decision' | 'problem' }): void {
    this.log({ kind: 'comment', commentKind: options?.kind ?? 'note', text });
  }

  setTitle(title: string): void {
    this.log({ kind: 'title', title });
  }

  setCategory(path: WaldeCaseCategory): void {
    this.log({ kind: 'category', category: path });
  }

  setTag(key: string, value: string): void {
    this.log({ kind: 'tag', key, value });
  }

  attachFile(file: NewTaskCaseFile): Promise<string> {
    return this.#deps.collector.attach(file, async ({ name, contentType, sizeBytes, sha256 }) => {
      this.write({ kind: 'file', name, contentType, sizeBytes });
      return { kind: 'uploaded', fileId: sha256.slice(0, 32) };
    });
  }

  async openFile(_id: string): Promise<TaskCaseFile> {
    throw new WaldeUsageError('This run has no case, so there is no file to open. Pass the contents in the input, or run the task as a workflow step.');
  }

  private log(draft: StepPostDraft): void {
    const post = this.#deps.collector.add(draft);
    if (post !== null) {
      this.write({ ...post });
    }
  }

  private write(post: Readonly<Record<string, unknown>>): void {
    this.#deps.logger.info('Case post, only logged: this run has no case', { post });
  }
}
