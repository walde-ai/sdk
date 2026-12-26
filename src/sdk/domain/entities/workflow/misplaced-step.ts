import { cloudSourcePathOf } from '@/sdk/domain/entities/cloud-source-path';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

/** A step that waits for an answer, by the name its file gives it. */
export interface WaitingStep {
  readonly kind: 'callback' | 'human';
  readonly name: string;
}

/** The refusal of such a step outside the steps directory. */
export function misplacedWaitingStep(filePath: string, { kind, name }: WaitingStep): WaldeConfigurationError {
  return misplaced(filePath, `the ${kind} step "${name}"; move it to dev/cloud/src/steps.`);
}

/** The refusal of a task in the steps directory, which holds the classes that only a workflow runs. */
export function misplacedTask(filePath: string): WaldeConfigurationError {
  return misplaced(filePath, 'a task; move it to dev/cloud/src/tasks.');
}

function misplaced(filePath: string, rest: string): WaldeConfigurationError {
  return new WaldeConfigurationError(`${cloudSourcePathOf(filePath)} exports ${rest}`, { filePath });
}
