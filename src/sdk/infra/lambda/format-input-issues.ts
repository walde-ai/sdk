import { WaldeInputIssue } from '@/sdk/domain/entities/api';

/**
 * Maximum number of per-field issues rendered in a validation error message.
 * Bounding the list keeps the 400 response small and prevents the error echo
 * from becoming its own abuse surface on public endpoints.
 */
const MAX_RENDERED_ISSUES = 10;

/**
 * Renders one issue's field path. Zod locates issues with an array of property
 * keys (e.g. `['address', 'street']` or `['items', 0]`); a root-level issue
 * (the whole input had the wrong shape) carries an empty path and is rendered
 * as `input`.
 */
function renderIssuePath(issue: WaldeInputIssue): string {
  if (issue.path.length === 0) {
    return 'input';
  }
  return issue.path.map((segment) => String(segment)).join('.');
}

/**
 * Formats schema-validation issues into the stable client-facing error string:
 * the `Invalid input:` prefix followed by a semicolon-separated list of the
 * first issues, each rendered as `<field path> (<issue message>)`. At most ten
 * issues are included; when more exist the string ends with a count of the
 * omitted ones.
 *
 * Clients must rely on the `Invalid input:` prefix and the HTTP status for
 * programmatic decisions — the per-issue prose varies with the schema's zod
 * version and checks.
 */
export function formatInputIssues(issues: ReadonlyArray<WaldeInputIssue>): string {
  const rendered = issues
    .slice(0, MAX_RENDERED_ISSUES)
    .map((issue) => `${renderIssuePath(issue)} (${issue.message})`);
  const omittedCount = issues.length - Math.min(issues.length, MAX_RENDERED_ISSUES);
  const omissionSuffix = omittedCount > 0 ? `; +${omittedCount} more issues` : '';
  return `Invalid input: ${rendered.join('; ')}${omissionSuffix}`;
}
