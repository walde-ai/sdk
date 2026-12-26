/**
 * Abstract base class of the categories a project files its cases under.
 *
 * Extend it in `dev/cloud/src/cases/categories.ts`, the only file of that
 * directory the push reads, in a class of any name. A case has at most one
 * category, and only a path of this list. `walde push` publishes the list,
 * and a path that leaves it stays on the cases that have it.
 */
export abstract class WaldeCaseCategories {
  /**
   * The categories, in the order pickers offer them. A path is one or more
   * names separated by `/`, such as `orders/new`: each name has 1 to 60
   * lowercase letters, digits or dashes and never starts or ends with a
   * dash. Paths with a shared prefix form folders. No case can sit in
   * `orders` itself unless `orders` is in the list too.
   */
  abstract readonly paths: readonly string[];
}

/** The class of a project's categories, which the push creates without arguments. */
export type WaldeCaseCategoriesClass = new () => WaldeCaseCategories;

/** Whether a value is a class that extends `WaldeCaseCategories`. */
export function isWaldeCaseCategoriesClass(value: unknown): value is WaldeCaseCategoriesClass {
  return typeof value === 'function'
    && (value as { prototype?: unknown }).prototype instanceof WaldeCaseCategories;
}
