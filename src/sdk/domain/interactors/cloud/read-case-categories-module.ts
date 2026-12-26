import { CaseCategoriesDefinitionReader, type ProjectCaseCategories } from '@/sdk/domain/entities/case/case-categories-definition-reader';

/**
 * The case categories a file of `dev/cloud/src/cases` declares, with their class.
 * The push's generated descriptor entry calls it for every file of the
 * directory inside the child process, after the tasks have loaded and before
 * the workflows; `walde dev` calls it before it listens.
 */
export function readCaseCategoriesModule(load: () => object, filePath: string): ProjectCaseCategories {
  return new CaseCategoriesDefinitionReader().fromModule(load, filePath);
}
