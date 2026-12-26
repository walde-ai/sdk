import * as path from 'path';

import { Result, err, ok } from '@/std';
import { WaldeUnexpectedError, type WaldeError } from '@/sdk/domain/errors';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { CASE_CATEGORIES_REGISTRY_RELATIVE_PATH, renderCaseCategoriesRegistry } from './render-case-categories-registry';

export const CASE_CATEGORIES_RELATIVE_PATH = 'dev/cloud/src/cases/categories.ts';

export interface SyncCaseCategoriesRegistryParams {
  /** Absolute path to the project root (the folder containing walde.json). */
  readonly targetPath: string;
}

/**
 * Keeps the registry that types `this.context.case.setCategory` in step with
 * the categories file of the project. A project that never had one gets no
 * registry, and one that removed it keeps an empty registry. The file is not
 * evaluated: the type check that follows reads its class.
 */
export class SyncCaseCategoriesRegistry {
  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {}

  async execute({ targetPath }: SyncCaseCategoriesRegistryParams): Promise<Result<void, WaldeError>> {
    const { scaffoldingRepo } = this;
    try {
      const declared = await scaffoldingRepo.fileExists(path.join(targetPath, CASE_CATEGORIES_RELATIVE_PATH));
      const registryPath = path.join(targetPath, CASE_CATEGORIES_REGISTRY_RELATIVE_PATH);
      const existing = (await scaffoldingRepo.fileExists(registryPath)) ? await scaffoldingRepo.readFile(registryPath) : null;
      const rendered = renderCaseCategoriesRegistry({ declared });
      if (existing === null ? declared : existing !== rendered) {
        await scaffoldingRepo.writeFile(registryPath, rendered);
      }
      return ok(undefined);
    } catch (error) {
      return err(new WaldeUnexpectedError('Failed to write the registry of the case categories', error instanceof Error ? error : new Error(String(error))));
    }
  }
}
