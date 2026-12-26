/**
 * The limits and the pattern of the categories of a case. The platform keeps
 * its own in `packages/cases/src/domain/entities/case-limits.ts`, and a test
 * of the API compares the two, so this module imports nothing.
 */

/** The most categories a project declares. */
export const MAX_CASE_CATEGORIES = 500;

/** The longest category, in characters. */
export const MAX_CASE_CATEGORY_CHARS = 200;

/** One name of a category, by the rule for the name of a store. */
export const CASE_CATEGORY_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
