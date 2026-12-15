import { WaldeInputIssue } from '@/sdk/domain/entities/api';
import { formatIssueList } from '@/sdk/domain/entities/input-issues';

/**
 * Formats schema-validation issues into the stable client-facing error string:
 * the `Invalid input:` prefix followed by a semicolon-separated list of the
 * first issues, each rendered as `<field path> (<issue message>)`. At most ten
 * issues are included; when more exist the string ends with a count of the
 * omitted ones. The issue rendering itself lives in the domain, where the
 * store's schema errors share it.
 *
 * Clients must rely on the `Invalid input:` prefix and the HTTP status for
 * programmatic decisions — the per-issue prose varies with the schema's zod
 * version and checks.
 */
export function formatInputIssues(issues: ReadonlyArray<WaldeInputIssue>): string {
  return `Invalid input: ${formatIssueList(issues)}`;
}
