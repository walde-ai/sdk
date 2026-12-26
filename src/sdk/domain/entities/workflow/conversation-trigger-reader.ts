import { type JsonSchemaDocument, jsonSchemaBytes } from '@/sdk/domain/entities/json-schema/export-json-schema';
import type { DeclaredTrigger } from '@/sdk/domain/entities/queued-trigger-reader';
import { isAcceptedTimeZone } from '@/sdk/domain/entities/schedule-spec';
import { type Result, err, ok } from '@/std';

import { readSchemaOfPlatform } from './schema-of-platform-reader';
import { LINE_BREAK_PATTERN, MAX_CONVERSATION_DESCRIPTION_CHARS, MAX_CONVERSATION_INPUT_BYTES, MAX_CONVERSATION_TITLE_CHARS } from './workflow-limits';
import type { WorkflowConversationTriggerSource } from './workflow-source';

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOneLine(value: unknown, maxChars: number): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= maxChars && !LINE_BREAK_PATTERN.test(value);
}

function readInput(id: string, input: unknown): Result<JsonSchemaDocument, string> {
  if (input === undefined || input === null) {
    return err(`The trigger "${id}" has no input. Declare the fields that the agent may fill, or z.object({}) for none.`);
  }
  const reading = readSchemaOfPlatform(input, 'input');
  if (reading.isErr()) {
    return err(`The input of the trigger "${id}" ${reading.error}`);
  }
  const bytes = jsonSchemaBytes(reading.value);
  return bytes > MAX_CONVERSATION_INPUT_BYTES
    ? err(`The input of the trigger "${id}" takes ${bytes} bytes as JSON Schema, exceeding the limit of ${MAX_CONVERSATION_INPUT_BYTES}.`)
    : reading;
}

/** The options of a `conversation` trigger as plain data, or its first problem as a whole sentence. */
export function readConversationTrigger(id: string, { options }: DeclaredTrigger): Result<WorkflowConversationTriggerSource, string> {
  if (!isRecord(options)) {
    return err(`The trigger "${id}" has no options. Declare it with WaldeTrigger.conversation("${id}", { title, description, input, timeZone, confirm }).`);
  }
  const { title, description, timeZone, confirm } = options;
  if (!isOneLine(title, MAX_CONVERSATION_TITLE_CHARS)) {
    return err(`The title of the trigger "${id}" must be one line of 1 to ${MAX_CONVERSATION_TITLE_CHARS} characters.`);
  }
  if (!isOneLine(description, MAX_CONVERSATION_DESCRIPTION_CHARS)) {
    return err(`The description of the trigger "${id}" must be one line of 1 to ${MAX_CONVERSATION_DESCRIPTION_CHARS} characters.`);
  }
  if (typeof timeZone !== 'string' || !isAcceptedTimeZone(timeZone)) {
    return err(`The timeZone of the trigger "${id}" must be the name of a time zone, such as "Europe/Rome" or "UTC".`);
  }
  if (typeof confirm !== 'boolean') {
    return err(`The trigger "${id}" needs confirm: true when the workflow orders, pays or sends something, and confirm: false when a start without asking does no harm.`);
  }
  const input = readInput(id, options.input);
  return input.isErr() ? input : ok({ kind: 'conversation', id, title, description, input: input.value, timeZone, confirm });
}
