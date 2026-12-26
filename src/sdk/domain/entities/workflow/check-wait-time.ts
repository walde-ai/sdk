import { describeJsonSchema } from '@/sdk/domain/entities/json-schema/describe-json-schema';
import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';
import { type JsonSchemaPart, documentPart, resolvePart, shapeOf } from '@/sdk/domain/entities/json-schema/json-schema-part';

import { type StateField, optionalPart } from './state-field';
import { MAX_WAIT_SECONDS } from './workflow-limits';
import type { WorkflowSettingSource } from './workflow-source';

export interface WaitTimeToCheck {
  /** The key of the step. */
  readonly key: string;
  /** How a warning names the workflow. */
  readonly label: string;
  readonly stateSchema: JsonSchemaDocument;
  /** What the callback of `waitUntil` names. */
  readonly time: StateField;
}

export interface WaitTimeReport {
  readonly problems: readonly string[];
  readonly warnings: readonly string[];
}

/** The format of a text with a date, a time and an offset. */
const TIME_FORMAT = 'date-time';

/** What the push says of a duration that `wait` was given, or nothing. */
export function checkWaitDuration(key: string, { value, given }: WorkflowSettingSource): readonly string[] {
  return value !== null && value >= 1 && value <= MAX_WAIT_SECONDS
    ? []
    : [`The step "${key}" waits for ${given}; a wait is a whole number followed by s, m, h or d, from 1 second to 365 days, such as '30m' or '2d'.`];
}

/** The format that a text declares, or null. The shape of a schema leaves it out. */
function formatOf(text: JsonSchemaPart): string | null {
  const { format } = resolvePart(text)!.schema as { readonly format?: unknown };
  return typeof format === 'string' ? format : null;
}

/**
 * Checks the field that a step waits until. The engine reads it once, when
 * the run reaches the step, and only a text with a date, a time and an
 * offset names one moment. A text that promises less is accepted with a
 * warning, because the state may have declared it long before the wait.
 */
export function checkWaitTime({ key, label, stateSchema, time: { path, part } }: WaitTimeToCheck): WaitTimeReport {
  const field = path.join('.');
  const subject = `The step "${key}" waits until "${field}"`;
  const { kind } = shapeOf(part);
  const format = kind === 'string' ? formatOf(part) : null;
  const isUnknown = kind === 'any' || kind === 'opaque';
  if (!isUnknown && (kind !== 'string' || (format !== null && format !== TIME_FORMAT))) {
    const type = format === null ? describeJsonSchema(part) : `string with the format "${format}"`;
    return { problems: [`${subject}, which is ${type}; use a string with a date, a time and an offset, such as z.iso.datetime({ offset: true }).`], warnings: [] };
  }
  const optional = optionalPart(documentPart(stateSchema), path);
  if (optional !== null) {
    return { problems: [`${subject}, and "${optional}" is optional there.`], warnings: [] };
  }
  if (isUnknown) {
    return { problems: [], warnings: [`${label}: the type of "${field}" read by the step "${key}" could not be checked.`] };
  }
  return {
    problems: [],
    warnings: format === TIME_FORMAT ? [] : [
      `${label}: the step "${key}" waits until "${field}", which accepts any text. Declare it as z.iso.datetime({ offset: true }), so that a wrong time is refused when it is written.`,
    ],
  };
}
