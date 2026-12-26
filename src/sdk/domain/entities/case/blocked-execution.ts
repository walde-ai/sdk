import type { CasePageParams } from './case-operations';
import type { SiteVersionRef } from './site-version';

/** The case of a run. */
export interface CaseOfExecution {
  readonly id: string;
  readonly reference: number;
}

/** A run that is paused because its next step needs a blocked version. */
export interface BlockedExecution {
  readonly case: CaseOfExecution;
  readonly executionId: string;
  readonly workflow: string;
  readonly workflowVersion: number;
  /** The step that was not started. */
  readonly step: string;
  /** The last change of the run: its pause, or a move to another version since. */
  readonly pausedAt: string;
}

/** What a release did to one of these runs. */
export interface ReleasedExecution {
  readonly case: CaseOfExecution;
  readonly executionId: string;
  readonly workflow: string;
  /** The version that the run is on after the release. */
  readonly workflowVersion: number;
  /** `moved` and `resumed` go on. `held` stays paused. */
  readonly outcome: 'moved' | 'resumed' | 'held';
  /** Why the run is held, or null when it goes on. */
  readonly code: 'still-blocked' | 'inside-list' | 'retired' | 'upgrade-failed' | 'definition-unreadable' | 'version-missing' | 'unreadable' | 'busy' | null;
  readonly message: string | null;
}

export interface BlockedExecutionsParams extends CasePageParams {
  readonly version: SiteVersionRef;
}

export interface ReleaseBlockedParams {
  readonly version: SiteVersionRef;
  /** `move` takes the runs to the current version of their workflow first. `resume` needs the version unblocked. */
  readonly mode: 'move' | 'resume';
  readonly cursor?: string;
}
