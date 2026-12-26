import type { AccessSet } from './access-set';
import type { CloudApiCustomPath } from './cloud-api-custom-path';
import type { CloudApiAuthSummary } from './cloud-api-auth-summary';
import type { CloudDeployChanges } from './cloud-deploy-changes';
import type { PlannedContainerPoolGroup } from './container-pool-group';
import { poolMemoryPerRunMb, type ContainerSize } from './container-runtime-rule';
import type { PlannedSharedLambda, SharedRuntimeKind } from './shared-lambda';
import type { UnconfiguredRequiredEntry } from './site-environment';
import type { UndeclaredEnvironmentRead } from './undeclared-environment-read';

/** One row of the trigger summary of a push: a trigger the push declares, as the developer wrote it. */
export interface CloudDeployTriggerSummaryRow {
  /** The name of the task that declares the trigger. */
  taskName: string;
  /** The id of the trigger inside its task. */
  triggerId: string;
  /** The kind of the trigger: `schedule` or `event`. */
  kind: string;
  /** Where the task runs: in a `lambda`, as a `job` in a container of its own, or in a container `pool`. */
  runsIn: 'lambda' | 'job' | 'pool';
  /** The trigger as the developer wrote it: a schedule as `WaldeSchedule.describe()` answers it (`every day at 08:00 Europe/Rome`), an event as its name. */
  description: string;
}

/** One row of the workflow trigger summary of a push: a schedule, an event, a WhatsApp command or a request in a conversation, which starts runs of a workflow. */
export interface CloudDeployWorkflowTriggerSummaryRow {
  readonly workflowName: string;
  /** The id of the trigger inside its workflow. */
  readonly triggerId: string;
  readonly kind: 'schedule' | 'event' | 'whatsapp' | 'conversation';
  /** The trigger as the developer wrote it: a schedule as `WaldeSchedule.describe()` answers it, an event as its name, a command with its slash, a request by its title. */
  readonly description: string;
}

/** One Lambda of a push that several tasks may share, with what the code of every one of them can reach. */
export interface CloudSharedLambda {
  /** The name of the runtime the tasks declare. */
  readonly runtime: string;
  readonly kind: SharedRuntimeKind;
  readonly lambdaName: string;
  /** The tasks it runs, sorted. */
  readonly tasks: readonly string[];
  /** One line per resource the Lambda may use, such as `store orders: read, write`. */
  readonly permissions: readonly string[];
  /** The names of the secrets the Lambda receives, sorted. */
  readonly secrets: readonly string[];
}

function describePermissions(accessSet: AccessSet): readonly string[] {
  return Object.freeze(accessSet.permissions.map((grant) => `${grant.kind} ${grant.name}: ${grant.capabilities.join(', ')}`));
}

/** A planned shared Lambda as the push result carries it. */
export function describeSharedLambda(planned: PlannedSharedLambda): CloudSharedLambda {
  return Object.freeze({
    runtime: planned.name,
    kind: planned.kind,
    lambdaName: planned.lambdaName,
    tasks: planned.tasks,
    permissions: describePermissions(planned.accessSet),
    secrets: planned.accessSet.secrets,
  });
}

/** One group of a container pool: the tasks that share its containers, and what the code of every one of them can reach. */
export interface CloudContainerPoolGroup {
  /** The name of the pool the tasks declare. */
  readonly pool: string;
  readonly size: ContainerSize;
  /** The tasks of the group, sorted. */
  readonly tasks: readonly string[];
  /** One line per resource the tasks may use, such as `store messages: read`. */
  readonly permissions: readonly string[];
  /** The names of the secrets the tasks receive, sorted. */
  readonly secrets: readonly string[];
  readonly runsPerContainer: number;
  /** The share of the container's memory each run gets. */
  readonly memoryPerRunMb: number;
  /** The most containers this group has at the same time. */
  readonly maxContainers: number;
  /** How many containers of this group stay on without a run. */
  readonly minWarm: number;
}

/** A planned group as the push result carries it. */
export function describeContainerPoolGroup(planned: PlannedContainerPoolGroup): CloudContainerPoolGroup {
  return Object.freeze({
    pool: planned.pool,
    size: planned.size,
    tasks: planned.tasks,
    permissions: describePermissions(planned.accessSet),
    secrets: planned.accessSet.secrets,
    runsPerContainer: planned.runsPerContainer,
    memoryPerRunMb: poolMemoryPerRunMb(planned.size, planned.runsPerContainer),
    maxContainers: planned.maxContainers,
    minWarm: planned.minWarm,
  });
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
  /** The versions, as `<task>@<version>`, that the deploy gave tasks which workflows use, at most 100; empty without workflows. */
  publishedTaskVersions: readonly string[];
  /** The earlier versions the site keeps for workflows and their runs, at most 100; empty without workflows. */
  keptTaskVersions: readonly string[];
  /** The versions, as `<workflow>@<version>`, that the deploy published; empty when no workflow changed. */
  publishedWorkflows: readonly string[];
  /**
   * What the platform says about the containers of the account, such as an AWS
   * limit below what the project can use; empty when there is nothing to say,
   * and when the platform is older than this field.
   */
  containerWarnings: readonly string[];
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
  /**
   * The reads of configuration by a task that does not declare it, sorted by
   * task, then file, then line; empty when there are none. A task named here
   * keeps receiving every variable and secret of the site, any other only
   * the entries it declares.
   */
  undeclaredReads: readonly UndeclaredEnvironmentRead[];
  /** Summary of every pushed API's normalized auth rule (`defaultPool === ''` when no pools exist). */
  authSummary: CloudApiAuthSummary;
  /**
   * One row per trigger the pushed tasks declare, in task name then trigger
   * id order; empty when the project declares none.
   */
  triggerSummary: readonly CloudDeployTriggerSummaryRow[];
  /** The same for the triggers of the workflows, in workflow name order; empty when no workflow declares one. */
  workflowTriggerSummary: readonly CloudDeployWorkflowTriggerSummaryRow[];
  /**
   * The Lambdas of the `grouped` and `pooled` runtimes, by runtime name, as
   * the push grouped them; empty when no task declares a shared runtime.
   */
  sharedLambdas: readonly CloudSharedLambda[];
  /** The groups of the container pools, by pool name; empty when no task declares one. */
  containerPools: readonly CloudContainerPoolGroup[];
  /** The APIs that declare a path of their own, by name; empty when none does. */
  customPaths: readonly CloudApiCustomPath[];
}
