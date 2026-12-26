import {
  WORKFLOW_UPGRADE_API_VERSION, WORKFLOW_UPGRADE_MARKER, type WorkflowUpgradeInvocationV1, type WorkflowUpgradeResultV1,
} from '@/sdk/contracts/workflow-upgrade/v1/workflow-upgrade-v1';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import { errorLogFields } from '@/sdk/domain/entities/thrown-error';
import { WORKFLOW_UPGRADE_TASK_KIND, workflowUpgradeTaskNameOf } from '@/sdk/domain/entities/workflow/workflow-upgrade-task';
import { WaldeSystemError } from '@/sdk/domain/errors';
import { UpgradeWorkflowState } from '@/sdk/domain/interactors/workflows/upgrade-workflow-state';
import type { TaskHostContext } from '@/sdk/domain/ports/in/task-host-context';
import { JsonTaskLogger, taskLogSiteFromEnvironment } from '@/sdk/infra/runtime/json-task-logger';

export interface WorkflowUpgradeHandlerDependencies {
  readonly workflow: string;
  readonly upgrade: UpgradeWorkflowState;
  readonly logger: (requestId: string) => ITaskLogger;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInvocation(event: unknown, workflow: string): event is WorkflowUpgradeInvocationV1 {
  return isRecord(event)
    && event.waldeInvocation === WORKFLOW_UPGRADE_MARKER
    && event.apiVersion === WORKFLOW_UPGRADE_API_VERSION
    && event.workflow === workflow
    && (event.fromClass === null || typeof event.fromClass === 'string')
    && typeof event.toClass === 'string'
    && isRecord(event.state);
}

/**
 * The Lambda that the workflow engine calls when a run moves to a version with
 * another form of the state. A problem of the project's `upgrade` is an
 * answer, and its details go to the log, the only place that keeps the stack.
 * A message that is not the engine's throws.
 */
export class WorkflowUpgradeHandler {
  constructor(private readonly dependencies: WorkflowUpgradeHandlerDependencies) {}

  async handle(event: unknown, host?: TaskHostContext): Promise<WorkflowUpgradeResultV1> {
    const { workflow, upgrade, logger } = this.dependencies;
    if (!isInvocation(event, workflow)) {
      throw new WaldeSystemError(`The upgrade function of the workflow "${workflow}" received a message it cannot read`, undefined, { workflow });
    }
    const result = upgrade.execute(event);
    if (result.status === 'upgraded') {
      return { apiVersion: WORKFLOW_UPGRADE_API_VERSION, status: 'upgraded', state: result.state };
    }
    const { error, ...failure } = result;
    logger(host?.awsRequestId ?? '').error('workflow.upgrade.failed', {
      workflow,
      fromClass: event.fromClass,
      toClass: event.toClass,
      versionClass: failure.versionClass,
      code: failure.code,
      reason: failure.message,
      ...(error === null ? {} : errorLogFields(error)),
    });
    return { apiVersion: WORKFLOW_UPGRADE_API_VERSION, ...failure };
  }
}

export interface WorkflowUpgradeSources {
  readonly workflow: string;
  /** The version classes of the workflow, the newest first. */
  readonly versions: readonly unknown[];
}

/** The entry of the bundle of an upgrade function, which the push generates. */
export function createWorkflowUpgradeHandler({ workflow, versions }: WorkflowUpgradeSources): WorkflowUpgradeHandler {
  const site = taskLogSiteFromEnvironment();
  const taskName = workflowUpgradeTaskNameOf(workflow);
  return new WorkflowUpgradeHandler({
    workflow,
    upgrade: new UpgradeWorkflowState(versions),
    logger: (id) => new JsonTaskLogger({ execution: { id, taskName, taskKind: WORKFLOW_UPGRADE_TASK_KIND }, triggerKind: 'workflow' }, undefined, site),
  });
}
