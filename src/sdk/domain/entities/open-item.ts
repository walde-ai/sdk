import type { StageDeploymentFailureReason } from './stage-deployment';

/** The states of a GitHub connection a person has to resolve. */
export type GitHubAttentionState = 'conflict' | 'no-access' | 'failed';

/** The newest deployment of a stage failed; it ends when a newer deployment starts, or after seven days. */
export interface DeploymentFailedOpenItem {
  readonly kind: 'deployment-failed';
  readonly projectId: string;
  readonly stageName: string;
  readonly deploymentId: string;
  readonly reason: StageDeploymentFailureReason;
  /** ISO instant the deployment finished. */
  readonly since: string;
}

/** A project's GitHub connection needs a person; it ends when the connection syncs again. */
export interface GitHubAttentionOpenItem {
  readonly kind: 'github-attention';
  readonly projectId: string;
  readonly state: GitHubAttentionState;
  /** The repository's full name, `owner/name`. */
  readonly repository: string;
  /** ISO instant of the last sync, or of the connection before its first one. */
  readonly since: string;
}

/**
 * Something that waits for a person, discriminated by `kind`. New kinds join
 * the union, so a reader skips a kind it does not know.
 */
export type OpenItem = DeploymentFailedOpenItem | GitHubAttentionOpenItem;
