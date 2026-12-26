import { WaldeConfigurationError } from '@/sdk/domain/errors';

/** The refusal of a plain task that nothing starts: no trigger, and no workflow with a step for it. It names the ways out. */
export function plainTaskWithoutTrigger(file: string): WaldeConfigurationError {
  return new WaldeConfigurationError(
    `The task file "${file}" declares a task of kind "task" with no trigger; declare one with WaldeTrigger.schedule(...) or WaldeTrigger.event(...), use it as a step of a workflow, or extend WaldeApi to serve it over HTTP.`,
    { file },
  );
}
