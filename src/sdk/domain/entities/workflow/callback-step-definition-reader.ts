import { cloudFileError, nameOfClassFile } from '@/sdk/domain/entities/cloud-class-file';
import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';

import { type WaitingStepFile, createWaitingStep, readAnswerSchema } from './read-waiting-step';
import type { WaldeCallbackStepClass } from './walde-callback-step';

/** A callback step as the push reads it. */
export interface CallbackStepDefinition {
  /** The name of its file, which is also that of its task. */
  readonly name: string;
  readonly stepClass: WaldeCallbackStepClass;
  /** The JSON Schema of the answer on its input side: what the other system has to write. */
  readonly outputSchema: JsonSchemaDocument;
}

/**
 * `CallbackStepDefinitionReader` turns a callback step into data, as
 * `AgentStepDefinitionReader` does for an agent step. It throws
 * `WaldeConfigurationError` on the first broken rule, with a message that
 * starts with the file.
 */
export class CallbackStepDefinitionReader {
  fromClass(stepClass: WaldeCallbackStepClass, filePath: string): CallbackStepDefinition {
    const name = nameOfClassFile(filePath);
    const file: WaitingStepFile = { filePath, label: `callback step "${name}"`, answer: 'callback' };
    const { outputSchema } = createWaitingStep(stepClass, file);
    if (outputSchema === undefined || outputSchema === null) {
      throw cloudFileError(filePath, `The ${file.label} has no outputSchema; declare what the other system must send back.`);
    }
    return Object.freeze({ name, stepClass, outputSchema: readAnswerSchema(outputSchema, file) });
  }
}
