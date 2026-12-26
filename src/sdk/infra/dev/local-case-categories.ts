import type { ProjectCaseCategories } from '@/sdk/domain/entities/case/case-categories-definition-reader';
import { readCaseCategoriesModule } from '@/sdk/domain/interactors/cloud/read-case-categories-module';
import { listCaseCategoriesFiles } from '@/sdk/infra/adapters/cloud-source-files';

import { loadProjectModule } from './load-project-module';

/**
 * The case categories of a project under `walde dev`: read as the push reads
 * them, so a file the push would refuse stops the start with the same
 * message. Nothing here files a case under one.
 */
export class LocalCaseCategories {
  constructor(private readonly casesDirectory: string) {}

  /** Reads the categories and prints how many the project has. A project without the file has none, and nothing is printed. */
  async load(): Promise<ProjectCaseCategories | null> {
    let caseCategories: ProjectCaseCategories | null = null;
    for (const filePath of await listCaseCategoriesFiles(this.casesDirectory)) {
      caseCategories = readCaseCategoriesModule(await loadProjectModule(filePath), filePath);
      const { paths } = caseCategories;
      console.log(`Local case categories: ${paths.length} ${paths.length === 1 ? 'path' : 'paths'}`);
    }
    return caseCategories;
  }
}
