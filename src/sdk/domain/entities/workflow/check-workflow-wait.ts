import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';

import { type WaitTimeReport, checkWaitDuration, checkWaitTime } from './check-wait-time';
import type { CompiledWorkflowWait } from './compiled-workflow';
import type { WorkflowSettingSource, WorkflowWaitSource } from './workflow-source';
import { stateFieldAt } from './workflow-state-recorder';

export interface WorkflowWaitToCheck {
  /** The key of the step. */
  readonly key: string;
  /** How a warning names the workflow. */
  readonly label: string;
  readonly wait: WorkflowWaitSource;
  readonly stateSchema: JsonSchemaDocument;
}

export interface WorkflowWaitReport extends WaitTimeReport {
  /** The wait of the definition, or null when it has a problem. */
  readonly wait: CompiledWorkflowWait | null;
}

function refused(...problems: readonly string[]): WorkflowWaitReport {
  return { problems, warnings: [], wait: null };
}

function checkDuration(key: string, duration: WorkflowSettingSource): WorkflowWaitReport {
  const problems = checkWaitDuration(key, duration);
  return problems.length > 0 || duration.value === null ? refused(...problems) : { problems, warnings: [], wait: { kind: 'duration', seconds: duration.value } };
}

/** Checks what `wait` or `waitUntil` of one step was given, and answers the wait as the definition holds it. */
export function checkWorkflowWait({ key, label, wait, stateSchema }: WorkflowWaitToCheck): WorkflowWaitReport {
  if (wait.kind === 'duration') {
    return checkDuration(key, wait.duration);
  }
  const { time } = wait;
  switch (time.kind) {
    case 'refused':
      return refused(`The step "${key}" has a waitUntil that does not return a field of the state; return the field itself, such as s.pickupAt.`);
    case 'undeclared':
      return refused(`The step "${key}" waits until "${time.path.join('.')}", which the state does not declare.`);
    case 'field': {
      const report = checkWaitTime({ key, label, stateSchema, time: stateFieldAt(stateSchema, time.path) });
      return { ...report, wait: report.problems.length > 0 ? null : { kind: 'until', path: time.path } };
    }
  }
}
