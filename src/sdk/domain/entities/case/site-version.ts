import type { CasePageParams } from './case-operations';
import type { CaseAuthor } from './walde-case-event';

/** The number that a push gave to a task or to an agent of a site. */
export interface SiteVersionRef {
  readonly kind: 'task' | 'agent';
  readonly name: string;
  readonly version: number;
}

/** Why no step of a workflow starts the version. */
export interface SiteVersionBlock {
  /** Null for the run of an agent, as `by` is. */
  readonly reason: string | null;
  readonly by: CaseAuthor | null;
  readonly at: string;
}

/** A version that a step of a workflow can run. */
export interface SiteVersion extends SiteVersionRef {
  /** `kept` for an older one that a run may still need. Of a `deleted` one only the block is left. */
  readonly state: 'current' | 'kept' | 'deleted';
  /** Null for a deleted one. */
  readonly publishedAt: string | null;
  /** Null for a version that is not blocked. */
  readonly block: SiteVersionBlock | null;
}

export interface SiteVersionListParams extends CasePageParams {
  /** The task or the agent whose versions are listed, instead of all. */
  readonly name?: string;
  /** Lists what is blocked, with the versions whose code was deleted since. */
  readonly blocked?: true;
}

export interface SiteVersionBlockParams extends SiteVersionRef {
  /** One line of at most 300 characters. It stands on the case of every run that meets the block. */
  readonly reason: string;
}
