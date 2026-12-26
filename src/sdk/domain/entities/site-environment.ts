import type { Option } from '@/std';

export type SiteEnvironmentPropagationState = 'PENDING' | 'APPLIED' | 'FAILED';

export interface SiteEnvironmentVariable {
  readonly name: string;
  readonly kind: 'variable';
  readonly required: boolean;
  readonly usedBy: readonly string[];
  readonly configured: boolean;
  readonly value: Option<string>;
  readonly updatedAt: string;
}

export interface SiteEnvironmentSecret {
  readonly name: string;
  readonly kind: 'secret';
  readonly required: boolean;
  readonly usedBy: readonly string[];
  readonly configured: boolean;
  readonly updatedAt: string;
}

export type SiteEnvironmentEntry = SiteEnvironmentVariable | SiteEnvironmentSecret;

export interface SiteEnvironmentPropagation {
  readonly state: SiteEnvironmentPropagationState;
  readonly revision: number;
  readonly appliedRevision: number;
  readonly error: string;
}

export interface SiteEnvironmentSize {
  readonly bytes: number;
  readonly limit: number;
}

export interface SiteEnvironment {
  readonly siteId: string;
  readonly entries: readonly SiteEnvironmentEntry[];
  readonly propagation: SiteEnvironmentPropagation;
  readonly size: SiteEnvironmentSize;
}

/**
 * One required entry the site holds no value for, of the kind its
 * declarations name: the tasks that read it (`connector:<name>` for a connector, and `user-pool:<name>` for a
 * federated pool's provider credentials) cannot run until it is set.
 */
export interface UnconfiguredRequiredEntry {
  readonly name: string;
  readonly kind: 'variable' | 'secret';
  /** The sorted task names, `connector:<name>` and `user-pool:<name>` entries, that declare it. */
  readonly usedBy: readonly string[];
}

/**
 * The required entries of a site's environment without a value, sorted by
 * name: what push, `walde deploy status`, `walde deploy restore`, and
 * `walde env list` warn about. An entry stored under another kind than the
 * one declared counts as without a value, as the platform reports it.
 */
export function unconfiguredRequiredEntriesOf(environment: Pick<SiteEnvironment, 'entries'>): UnconfiguredRequiredEntry[] {
  return environment.entries
    .filter((entry) => entry.required && !entry.configured)
    .map((entry) => Object.freeze({ name: entry.name, kind: entry.kind, usedBy: [...entry.usedBy].sort() }))
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
}
