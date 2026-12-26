import { cloudSourcePathOf } from '@/sdk/domain/entities/cloud-source-path';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

import { type WaldeCaseCategoriesClass, isWaldeCaseCategoriesClass } from './case-categories';
import { CASE_CATEGORY_NAME_PATTERN, MAX_CASE_CATEGORIES, MAX_CASE_CATEGORY_CHARS } from './case-category-limits';

const CATEGORIES_FILE_NAME = 'categories.ts';

/** The case categories of a project: the class of its file, by which a workflow names them, and the paths in declared order. */
export interface ProjectCaseCategories {
  readonly categoriesClass: WaldeCaseCategoriesClass;
  readonly paths: readonly string[];
}

function refuse(filePath: string, problem: string): WaldeConfigurationError {
  return new WaldeConfigurationError(`The case categories file "${cloudSourcePathOf(filePath)}" ${problem}`, { filePath });
}

/** Runs code of the project, whose error is reported against the file. */
function runProjectCode<T>(filePath: string, run: () => T): T {
  try {
    return run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw refuse(filePath, `could not be read: ${message.trimEnd().replace(/\.$/, '')}.`);
  }
}

/** A misspelled file name would otherwise leave the project without categories and without a message. */
function assertFileName(filePath: string): void {
  if (filePath.split(/[\\/]/).pop() !== CATEGORIES_FILE_NAME) {
    throw new WaldeConfigurationError(
      `The file "${cloudSourcePathOf(filePath)}" is not read; dev/cloud/src/cases holds only ${CATEGORIES_FILE_NAME}.`,
      { filePath },
    );
  }
}

function classOfModule(moduleNamespace: object, filePath: string): WaldeCaseCategoriesClass {
  const named = Object.entries(moduleNamespace).filter(([name]) => name !== 'default').map(([, value]): unknown => value);
  const classes = [...new Set(named.filter(isWaldeCaseCategoriesClass))];
  if (classes.length !== 1) {
    throw refuse(filePath, `must export by name exactly one class that extends WaldeCaseCategories; found ${classes.length}.`);
  }
  return classes[0];
}

function isListOfStrings(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function assertPaths(paths: readonly string[], filePath: string): void {
  if (paths.length === 0) {
    throw refuse(filePath, 'declares no path; add one, or remove the file.');
  }
  const invalid = paths.find((path) => !path.split('/').every((name) => CASE_CATEGORY_NAME_PATTERN.test(name)));
  if (invalid !== undefined) {
    throw refuse(filePath, `declares the invalid path "${invalid}"; a path is names separated by "/", each 1 to 60 lowercase letters, digits or dashes that never start or end with a dash.`);
  }
  const long = paths.find((path) => path.length > MAX_CASE_CATEGORY_CHARS);
  if (long !== undefined) {
    throw refuse(filePath, `declares a path of ${long.length} characters, exceeding the limit of ${MAX_CASE_CATEGORY_CHARS}: "${long}".`);
  }
  const repeated = paths.find((path, index) => paths.indexOf(path) !== index);
  if (repeated !== undefined) {
    throw refuse(filePath, `declares the path "${repeated}" more than once.`);
  }
  if (paths.length > MAX_CASE_CATEGORIES) {
    throw refuse(filePath, `declares ${paths.length} paths, exceeding the limit of ${MAX_CASE_CATEGORIES}.`);
  }
}

/**
 * `CaseCategoriesDefinitionReader` turns the project's categories file into
 * its class and the list of its paths. It creates the class once, and
 * throws `WaldeConfigurationError` on the first problem. It is given every
 * file of `dev/cloud/src/cases` and refuses each but `categories.ts`.
 */
export class CaseCategoriesDefinitionReader {
  /** `load` runs the module and answers what it exports, so an error of the module itself is reported against the file too. */
  fromModule(load: () => object, filePath: string): ProjectCaseCategories {
    assertFileName(filePath);
    const categoriesClass = classOfModule(runProjectCode(filePath, load), filePath);
    const paths: unknown = runProjectCode(filePath, () => new categoriesClass().paths);
    if (!isListOfStrings(paths)) {
      throw refuse(filePath, 'declares paths that are not a list of strings.');
    }
    assertPaths(paths, filePath);
    return { categoriesClass, paths };
  }
}
