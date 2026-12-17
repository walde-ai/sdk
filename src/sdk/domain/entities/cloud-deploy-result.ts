import type { CloudApiAuthSummary } from './cloud-api-auth-summary';
import type { CloudDeployChanges } from './cloud-deploy-changes';

/**
 * What a push of cloud code answers once its deploy completed: the deploy's
 * id and state, what it changed, the Lambdas it created, updated or deleted
 * (empty arrays, kept for compatibility), and the warnings the push collected.
 */
export interface CloudDeployResult {
  /** The id of the deploy, as the platform's deploy status endpoint knows it. */
  deployId: string;
  /**
   * `completed`, or `unconfirmed` when the platform could not report the
   * outcome (the push then carries `UNCONFIRMED_DEPLOY_WARNING`).
   */
  deployState: 'completed' | 'unconfirmed';
  /** What the deploy changed; every count `0` when the outcome is unconfirmed. */
  changes: CloudDeployChanges;
  /** Always empty: see `changes`. */
  created: string[];
  updated: string[];
  deleted: string[];
  warnings: string[];
  /** The sorted names the push declared as required for which the site holds no value. */
  unconfiguredRequired: string[];
  /** Summary of every pushed API's normalized auth rule (`defaultPool === ''` when no pools exist). */
  authSummary: CloudApiAuthSummary;
}
