import type { CloudDeployChanges } from './cloud-deploy-changes';

/**
 * Where a cloud code deploy stands, as the platform answers it
 * (`GET /v1/sites/{id}/cloud-api-deploys/{deployId}`):
 * - `pending`: no outcome yet (queued behind another deploy of the site, or running);
 * - `completed`: the deploy applied the push;
 * - `refused`: the platform refused the push (a plan refusal such as
 *   `store/protected-removal`, or `deploy/busy`); nothing of it was applied;
 * - `failed`: the deploy failed in one of its phases.
 *
 * `unconfirmed` is the SDK's own state, never the platform's: the platform
 * has no deploy status route (an API older than the route, or one mid-deploy),
 * so the push knows only that the deploy was accepted.
 */
export type CloudDeployState = CloudDeployPlatformState | 'unconfirmed';

/** The states the platform answers: every state but the SDK's own `unconfirmed`. */
export type CloudDeployPlatformState = 'pending' | 'completed' | 'refused' | 'failed';

export interface CloudDeployStatus {
  readonly deployId: string;
  readonly state: CloudDeployState;
  /** When the deploy was requested (ISO 8601); absent only for `unconfirmed`. */
  readonly requestedAt?: string;
  /** When the deploy completed or failed (ISO 8601); absent while `pending`. */
  readonly finishedAt?: string;
  /** What the deploy changed; present when `completed`. */
  readonly changes?: CloudDeployChanges;
  /** The versions, as `<task>@<version>`, that the deploy gave tasks which workflows use; present when `completed`, unless the platform is older than task versions. */
  readonly publishedTaskVersions?: readonly string[];
  /** The earlier versions the site keeps for workflows and their runs; present as `publishedTaskVersions` is. */
  readonly keptTaskVersions?: readonly string[];
  /** The versions, as `<workflow>@<version>`, that the deploy published; present when `completed`, unless the platform is older than workflows. */
  readonly publishedWorkflows?: readonly string[];
  /** What the deploy says about the containers of the account; present when `completed`, absent from an older platform. */
  readonly containerWarnings?: readonly string[];
  /** What the deploy says about the workflows of the push; present as `containerWarnings` is. */
  readonly workflowWarnings?: readonly string[];
  /** What the deploy says about the agents of the push; present when `completed`, unless the platform is older than the member. */
  readonly agentWarnings?: readonly string[];
  readonly stage?: string;
  /** The stable reason code of a refusal, such as `store/protected-removal`, or of a deploy that ran out of time (`deploy/out-of-time`). */
  readonly reason?: string;
  /** The platform's message, which says what to do. */
  readonly message?: string;
  readonly storeName?: string;
  readonly userPoolName?: string;
}

/**
 * One deploy of a site's recent deploys, as `site({ id }).deploys().list()`
 * answers it: a status whose state is the platform's and whose request time
 * is always known.
 */
export interface CloudDeploySummary extends CloudDeployStatus {
  readonly state: CloudDeployPlatformState;
  readonly requestedAt: string;
}
