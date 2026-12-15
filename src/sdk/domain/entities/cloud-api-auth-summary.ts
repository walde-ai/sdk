import type { CloudApiAuthBranch, CloudApiAuthRule } from './cloud-api-auth-rule';

export interface CloudApiAuthSummaryEntry {
  readonly name: string;
  readonly detail: string;
}

export interface CloudApiAuthSummary {
  readonly defaultPool: string;
  readonly public: readonly CloudApiAuthSummaryEntry[];
  readonly authenticated: readonly CloudApiAuthSummaryEntry[];
  readonly restricted: readonly CloudApiAuthSummaryEntry[];
}

export interface BuildCloudApiAuthSummaryInput {
  readonly defaultPool: string;
  readonly apis: ReadonlyArray<{
    readonly name: string;
    readonly auth: CloudApiAuthRule;
  }>;
}

export const EMPTY_CLOUD_API_AUTH_SUMMARY: CloudApiAuthSummary = Object.freeze({
  defaultPool: '',
  public: Object.freeze([]),
  authenticated: Object.freeze([]),
  restricted: Object.freeze([]),
});

function formatBranch(branch: CloudApiAuthBranch, defaultPool: string): string {
  let base: string;
  if (branch.rule === 'signed-in') {
    base = 'signed in';
  } else if (branch.rule === 'groups-any') {
    base = `groups: ${branch.values.join(', ')}`;
  } else if (branch.rule === 'groups-all') {
    base = `all groups: ${branch.values.join(', ')}`;
  } else if (branch.rule === 'users') {
    base = `users: ${branch.values.length}`;
  } else {
    throw new Error(`Unexpected Cloud API auth branch rule: ${String(branch.rule)}`);
  }

  if (branch.pool !== defaultPool) {
    return `${branch.pool} ${base}`;
  }
  return base;
}

/**
 * Classifies every Cloud API into `public`, `authenticated`, or `restricted`,
 * sorted by API name, matching the summary contract of `walde dev` and
 * `walde push`.
 */
export function buildCloudApiAuthSummary(
  input: BuildCloudApiAuthSummaryInput,
): CloudApiAuthSummary {
  if (input.defaultPool === '') {
    return EMPTY_CLOUD_API_AUTH_SUMMARY;
  }

  const sortedApis = [...input.apis].sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  );

  const publicEntries: CloudApiAuthSummaryEntry[] = [];
  const authenticatedEntries: CloudApiAuthSummaryEntry[] = [];
  const restrictedEntries: CloudApiAuthSummaryEntry[] = [];

  for (const api of sortedApis) {
    const { name, auth } = api;
    if (auth.mode === 'public') {
      publicEntries.push(Object.freeze({ name, detail: '' }));
    } else if (auth.mode === 'optional') {
      const branch = auth.branches[0];
      const detail =
        branch !== undefined && branch.pool !== input.defaultPool
          ? `${branch.pool}, optional`
          : 'optional';
      authenticatedEntries.push(Object.freeze({ name, detail }));
    } else if (
      auth.mode === 'required' &&
      auth.branches.length === 1 &&
      auth.branches[0].rule === 'signed-in'
    ) {
      const branch = auth.branches[0];
      const detail = branch.pool !== input.defaultPool ? branch.pool : '';
      authenticatedEntries.push(Object.freeze({ name, detail }));
    } else if (auth.mode === 'required') {
      const detail = auth.branches
        .map((branch) => formatBranch(branch, input.defaultPool))
        .join(' or ');
      restrictedEntries.push(Object.freeze({ name, detail }));
    } else {
      throw new Error(`Unexpected Cloud API auth mode: ${String(auth.mode)}`);
    }
  }

  return Object.freeze({
    defaultPool: input.defaultPool,
    public: Object.freeze(publicEntries),
    authenticated: Object.freeze(authenticatedEntries),
    restricted: Object.freeze(restrictedEntries),
  });
}

function formatEntry(entry: CloudApiAuthSummaryEntry): string {
  return entry.detail.length > 0 ? `${entry.name} (${entry.detail})` : entry.name;
}

/**
 * Renders a `CloudApiAuthSummary` into its multi-line text representation.
 * Returns the empty string when the project declares no user pools or has no
 * APIs to display.
 */
export function renderAuthSummary(summary: CloudApiAuthSummary): string {
  if (summary.defaultPool === '') {
    return '';
  }

  const rows: Array<{ readonly label: string; readonly entries: readonly CloudApiAuthSummaryEntry[] }> = [];
  if (summary.public.length > 0) {
    rows.push({ label: `Public (${summary.public.length}):`, entries: summary.public });
  }
  if (summary.authenticated.length > 0) {
    rows.push({
      label: `Authenticated (${summary.authenticated.length}):`,
      entries: summary.authenticated,
    });
  }
  if (summary.restricted.length > 0) {
    rows.push({
      label: `Restricted (${summary.restricted.length}):`,
      entries: summary.restricted,
    });
  }

  if (rows.length === 0) {
    return '';
  }

  const maxLabelWidth = Math.max(...rows.map((row) => row.label.length));
  const lines: string[] = [`Auth summary (${summary.defaultPool}):`];
  for (const row of rows) {
    const padding = ' '.repeat(maxLabelWidth - row.label.length + 1);
    const items = row.entries.map(formatEntry).join(', ');
    lines.push(`  ${row.label}${padding}${items}`);
  }
  return lines.join('\n');
}
