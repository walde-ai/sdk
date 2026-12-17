/** What started a deployment of a project stage. */
export type StageDeploymentTrigger = 'push' | 'initial' | 'restore';

/** Whether a deployment's task published the UI of the stage's site. */
export type StageDeploymentUi = 'published' | 'not-published' | 'unknown';

/**
 * Why a deployment failed: the platform refused or could not dispatch it, a
 * step of the deploy task failed, the task timed out or stopped, or no outcome
 * arrived within 75 minutes of the request.
 */
export type StageDeploymentFailureReason =
  | 'refused'
  | 'dispatch'
  | 'checkout'
  | 'cloud-install'
  | 'user-pools'
  | 'cloud-typecheck'
  | 'ui-build'
  | 'cloud-push'
  | 'ui-push'
  | 'cache-invalidate'
  | 'push'
  | 'timeout'
  | 'stopped'
  | 'no-outcome'
  | 'unknown';

interface StageDeploymentBase {
  readonly deploymentId: string;
  readonly stageName: string;
  readonly siteId: string;
  /** The full 40-character commit id the deployment builds. */
  readonly changeId: string;
  /** The first line of the change's message; `''` when the change was never recorded. */
  readonly title: string;
  readonly trigger: StageDeploymentTrigger;
  readonly requestedAt: string;
}

/** A deployment whose task has not ended yet. */
export interface StageDeploymentInProgress extends StageDeploymentBase {
  readonly state: 'in-progress';
}

/** A deployment whose task ended with exit code 0. */
export interface StageDeploymentCompleted extends StageDeploymentBase {
  readonly state: 'completed';
  readonly finishedAt: string;
  readonly ui: StageDeploymentUi;
  /** The cloud code deploy the deployment pushed; `null` when it pushed none. */
  readonly cloudDeployId: string | null;
}

/** A deployment that was refused, could not be dispatched, or whose task failed. */
export interface StageDeploymentFailed extends StageDeploymentBase {
  readonly state: 'failed';
  readonly finishedAt: string;
  readonly reason: StageDeploymentFailureReason;
  readonly message: string;
  readonly ui: StageDeploymentUi;
  readonly cloudDeployId: string | null;
}

/** One deployment of one change to one project stage, discriminated by `state`. */
export type StageDeployment = StageDeploymentInProgress | StageDeploymentCompleted | StageDeploymentFailed;

/** The state of a deployment. */
export type StageDeploymentState = StageDeployment['state'];

/** A page of a stage's deployments, newest first. */
export interface StageDeploymentsPage {
  readonly deployments: StageDeployment[];
  /** The last row's `deploymentId` when older deployments exist, else `null`. */
  readonly nextBefore: string | null;
}
