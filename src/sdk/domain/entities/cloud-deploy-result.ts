import type { CloudApiAuthSummary } from './cloud-api-auth-summary';
import type { CloudDeployChanges } from './cloud-deploy-changes';
import type { UnconfiguredRequiredEntry } from './site-environment';

/** One row of the trigger summary of a push: a trigger the push declares, as the developer wrote it. */
export interface CloudDeployTriggerSummaryRow {
  /** The name of the task that declares the trigger. */
  taskName: string;
  /** The id of the trigger inside its task. */
  triggerId: string;
  /** The kind of the trigger: `schedule` or `event`. */
  kind: string;
  /** The trigger as the developer wrote it: a schedule as `WaldeSchedule.describe()` answers it (`every day at 08:00 Europe/Rome`), an event as its name. */
  description: string;
}

/**
 * What a push of cloud code answers once its deploy completed: the deploy's
 * id and state, what it changed, the Lambdas it created, updated or deleted
 * (empty arrays, kept for compatibility), the warnings the push collected,
 * and the triggers it declares.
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
  /**
   * The same entries as `unconfiguredRequired`, in the same order, each with
   * its declared kind and the tasks (and `user-pool:<name>` entries) that
   * need it; empty when the environment could not be read.
   */
  unconfiguredRequiredEntries: readonly UnconfiguredRequiredEntry[];
  /** Summary of every pushed API's normalized auth rule (`defaultPool === ''` when no pools exist). */
  authSummary: CloudApiAuthSummary;
  /**
   * One row per trigger the pushed tasks declare, in task name then trigger
   * id order; empty when the project declares none.
   */
  triggerSummary: readonly CloudDeployTriggerSummaryRow[];
}
