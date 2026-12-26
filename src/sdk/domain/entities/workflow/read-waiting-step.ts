import { cloudFileError } from '@/sdk/domain/entities/cloud-class-file';
import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';

import { readSchemaOfPlatform } from './schema-of-platform-reader';

/** The file of a step that waits for an answer from outside, and the words in which a refusal speaks of the two. */
export interface WaitingStepFile {
  readonly filePath: string;
  /** Such as `callback step "request-quote"`. */
  readonly label: string;
  /** What the step waits for, such as `callback`. */
  readonly answer: string;
}

/** Creates a step that waits for an answer. Only a workflow can run it, so one with triggers is refused. */
export function createWaitingStep<TStep extends { readonly triggers?: unknown }>(stepClass: new () => TStep, { filePath, label }: WaitingStepFile): TStep {
  const step = instantiate(stepClass, { filePath, label });
  const { triggers } = step;
  if (!Array.isArray(triggers) || triggers.length > 0) {
    throw cloudFileError(filePath, `The ${label} declares triggers; only a workflow can run it.`);
  }
  return step;
}

function instantiate<TStep>(stepClass: new () => TStep, { filePath, label }: Pick<WaitingStepFile, 'filePath' | 'label'>): TStep {
  try {
    return new stepClass();
  } catch (error) {
    throw cloudFileError(filePath, `The ${label} cannot be created: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The answer's schema on its input side. The platform checks an answer with this export alone, so what it cannot say is refused. */
export function readAnswerSchema(schema: unknown, { filePath, label, answer }: WaitingStepFile): JsonSchemaDocument {
  const reading = readSchemaOfPlatform(schema, answer);
  if (reading.isErr()) {
    throw cloudFileError(filePath, `The outputSchema of the ${label} ${reading.error}`);
  }
  return reading.value;
}
