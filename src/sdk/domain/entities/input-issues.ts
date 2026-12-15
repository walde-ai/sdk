import type { WaldeInputIssue } from './task-input';

/**
 * Maximum number of per-issue lines a schema error lists. The same bound the
 * input validation of a Cloud API applies, so a refusal names the first
 * problems without echoing a whole document back.
 */
export const MAX_RENDERED_ISSUES = 10;

/**
 * Renders one issue's field path. Zod locates issues with an array of property
 * keys (e.g. `['address', 'street']` or `['items', 0]`); a root-level issue
 * (the whole input had the wrong shape) carries an empty path and is rendered
 * as `input`.
 */
export function renderIssuePath(issue: WaldeInputIssue): string {
  if (issue.path.length === 0) {
    return 'input';
  }
  return issue.path.map((segment) => String(segment)).join('.');
}

/**
 * The first issues as `<field path> (<issue message>)`, joined by
 * semicolons. At most ten are included; when more exist the list ends with a
 * count of the omitted ones.
 */
export function formatIssueList(issues: ReadonlyArray<WaldeInputIssue>): string {
  const rendered = issues
    .slice(0, MAX_RENDERED_ISSUES)
    .map((issue) => `${renderIssuePath(issue)} (${issue.message})`);
  const omittedCount = issues.length - Math.min(issues.length, MAX_RENDERED_ISSUES);
  const omissionSuffix = omittedCount > 0 ? `; +${omittedCount} more issues` : '';
  return `${rendered.join('; ')}${omissionSuffix}`;
}

/**
 * The issues a schema error carries in its details: plain `{ path, message }`
 * pairs, bounded like the rendered list.
 */
export function plainIssues(issues: ReadonlyArray<WaldeInputIssue>): WaldeInputIssue[] {
  return issues.slice(0, MAX_RENDERED_ISSUES).map((issue) => ({ path: [...issue.path], message: issue.message }));
}
