import type { StageDeploymentFailureReason } from './stage-deployment';

/** A change's newest deployment on a stage that has not ended yet. */
export interface ChangeDeploymentInProgress {
  readonly state: 'in-progress';
  readonly deploymentId: string;
  readonly requestedAt: string;
}

/**
 * A completed deployment of the change on a stage: the stage's live
 * deployment when the change is what the stage shows now (`live: true`),
 * else the change's newest deployment there.
 */
export interface ChangeDeploymentCompleted {
  readonly state: 'completed';
  readonly deploymentId: string;
  readonly deployedAt: string;
  readonly live: boolean;
}

/** A change's newest deployment on a stage, which failed. */
export interface ChangeDeploymentFailed {
  readonly state: 'failed';
  readonly deploymentId: string;
  readonly requestedAt: string;
  readonly reason: StageDeploymentFailureReason;
  readonly message: string;
}

/** The cell of a change on one stage, discriminated by `state`. */
export type ChangeDeployment = ChangeDeploymentInProgress | ChangeDeploymentCompleted | ChangeDeploymentFailed;

/** One recorded commit of a project, with its deployment on each stage it went to. */
export interface ProjectChange {
  /** The full 40-character commit id. */
  readonly changeId: string;
  /** The first line of the message. */
  readonly title: string;
  readonly message: string;
  readonly author: string;
  /** The committer date, ISO 8601 UTC. */
  readonly createdAt: string;
  /** One cell per stage the change went to; a stage key is absent when it never went there. */
  readonly deployments: Readonly<Record<string, ChangeDeployment>>;
}

/** A page of a project's changes, newest first. */
export interface ProjectChangesPage {
  /** The project's stage names, in the project's order. */
  readonly stages: string[];
  readonly changes: ProjectChange[];
  /** How many changes the project has recorded. */
  readonly total: number;
  /** The last row's `changeId` when older changes exist, else `null`. */
  readonly nextBefore: string | null;
}
