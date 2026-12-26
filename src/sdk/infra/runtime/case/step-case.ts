import type { WaldeCaseCategory } from '@/sdk/domain/entities/case/case-categories-registry';
import type { NewTaskCaseFile, TaskCase, TaskCaseFile } from '@/sdk/domain/entities/task-case';
import { WaldeSystemError } from '@/sdk/domain/errors';
import type { IStepCaseFiles } from '@/sdk/domain/ports/out/step-case-files';

import type { CasePostCollector } from './case-post-collector';

export interface StepCaseDependencies {
  readonly collector: CasePostCollector;
  /** Null when the invocation names no route for files, as one from a platform older than this SDK. */
  readonly files: IStepCaseFiles | null;
}

/**
 * The case of a step. Its posts travel with the result, and its files go to
 * the platform at once. What it works with is private to the language, because
 * a handler can log its context and the access to the files has a token.
 */
export class StepCase implements TaskCase {
  readonly #deps: StepCaseDependencies;

  constructor(deps: StepCaseDependencies) {
    this.#deps = deps;
  }

  comment(text: string, options?: { readonly kind?: 'note' | 'decision' | 'problem' }): void {
    this.#deps.collector.add({ kind: 'comment', commentKind: options?.kind ?? 'note', text });
  }

  setTitle(title: string): void {
    this.#deps.collector.add({ kind: 'title', title });
  }

  setCategory(path: WaldeCaseCategory): void {
    this.#deps.collector.add({ kind: 'category', category: path });
  }

  setTag(key: string, value: string): void {
    this.#deps.collector.add({ kind: 'tag', key, value });
  }

  attachFile(file: NewTaskCaseFile): Promise<string> {
    return this.#deps.collector.attach(file, async (upload) => await this.files().upload(upload));
  }

  async openFile(id: string): Promise<TaskCaseFile> {
    return await this.files().open(id);
  }

  private files(): IStepCaseFiles {
    if (this.#deps.files === null) {
      throw new WaldeSystemError('Walde gave this step no access to the files of its case.', undefined);
    }
    return this.#deps.files;
  }
}
