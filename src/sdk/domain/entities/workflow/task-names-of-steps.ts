import type { CompiledWorkflow } from './compiled-workflow';

/** The names of the tasks that the steps of these workflows run. A wait runs none. */
export function taskNamesOfSteps(workflows: readonly Pick<CompiledWorkflow, 'steps'>[]): ReadonlySet<string> {
  return new Set(workflows.flatMap(({ steps }) => steps.flatMap((step) => (step.kind === 'wait' ? [] : [step.task.name]))));
}
