import type { WaldeCaseCategories } from './case-categories';

/**
 * The project's case categories as its tasks type them. The generated file
 * `dev/cloud/src/walde-case-categories-registry.ts` augments it with
 * `categories`, the exports of `dev/cloud/src/cases/categories.ts`, so a path
 * added there is known at once. In a project without that file the interface
 * stays empty.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface WaldeCaseCategoriesRegistry {}

type PathsOf<TExport> = TExport extends new () => WaldeCaseCategories & { readonly paths: readonly (infer TPath)[] } ? TPath : never;

type RegisteredPathsOf<TRegistry> = TRegistry extends { categories: infer TModule } ? { [K in keyof TModule]: PathsOf<TModule[K]> }[keyof TModule] : never;

/** The paths that a registry names. It is `string` for one without categories, and for a class whose `paths` have no `as const`. */
export type CaseCategoryIn<TRegistry> = [RegisteredPathsOf<TRegistry>] extends [never] ? string : RegisteredPathsOf<TRegistry>;

/** A category that the project declares. */
export type WaldeCaseCategory = CaseCategoryIn<WaldeCaseCategoriesRegistry>;
