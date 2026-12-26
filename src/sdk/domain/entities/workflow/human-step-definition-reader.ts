import { cloudFileError, nameOfClassFile } from '@/sdk/domain/entities/cloud-class-file';

import { readHumanChoices } from './human-choices';
import { readHumanReply } from './human-reply';
import { type WaitingStepFile, createWaitingStep, readAnswerSchema } from './read-waiting-step';
import type { WaldeHumanStepClass } from './walde-human-step';
import type { WorkflowHuman } from './workflow-source';

const CHANNELS: WorkflowHuman['channels'] = Object.freeze(['whatsapp'] as const);

/** A human step as the push reads it. */
export interface HumanStepDefinition {
  /** The name of its file, which is also that of its task. */
  readonly name: string;
  readonly stepClass: WaldeHumanStepClass;
  readonly human: WorkflowHuman;
}

/**
 * `HumanStepDefinitionReader` turns a human step into data, as
 * `CallbackStepDefinitionReader` does for a callback step. It throws
 * `WaldeConfigurationError` on the first broken rule, with a message that
 * starts with the file. It trusts no type, because nobody type-checks a
 * project before its push.
 */
export class HumanStepDefinitionReader {
  fromClass(stepClass: WaldeHumanStepClass, filePath: string): HumanStepDefinition {
    const name = nameOfClassFile(filePath);
    const file: WaitingStepFile = { filePath, label: `human step "${name}"`, answer: 'answer' };
    const { channels, choices: declaredChoices, outputSchema: schema, reply: declared } = createWaitingStep(stepClass, file);
    if (schema === undefined || schema === null) {
      throw cloudFileError(filePath, `The ${file.label} has no outputSchema; declare the fields that the answer fills.`);
    }
    const outputSchema = readAnswerSchema(schema, file);
    if (!isWhatsAppAlone(channels)) {
      throw cloudFileError(filePath, `The ${file.label} must declare channels = ['whatsapp'].`);
    }
    const choices = readHumanChoices(declaredChoices);
    if (!choices.ok) {
      throw cloudFileError(filePath, `The ${file.label} has invalid choices: ${choices.reason}. Declare 2 or 3, with labels of 1 to 20 characters that differ.`);
    }
    const reply = readHumanReply({ choices: choices.choices, declared, label: file.label, outputSchema, schema });
    if (!reply.ok) {
      throw cloudFileError(filePath, reply.problem);
    }
    return Object.freeze({ name, stepClass, human: Object.freeze({ outputSchema, channels: CHANNELS, choices: choices.choices, reply: reply.reply }) });
  }
}

function isWhatsAppAlone(channels: unknown): boolean {
  return Array.isArray(channels) && channels.length === 1 && channels[0] === 'whatsapp';
}
