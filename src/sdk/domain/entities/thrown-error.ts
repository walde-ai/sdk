import { maskCompletionTokens } from './workflow/mask-completion-tokens';

/** Stands for a value that JavaScript cannot write as text. */
const NO_TEXT = 'the task threw a value that has no text';

/**
 * The text of whatever a task threw: the message of an error, or the value
 * itself. Nobody type-checked the task, so the message can be anything, such
 * as the parsed body of an answer, or a getter that throws. This never throws,
 * because it runs where the runtime already reports a failure.
 */
export function thrownText(thrown: unknown): string {
  try {
    return thrown instanceof Error ? textOf(thrown.message) : String(thrown);
  } catch {
    return NO_TEXT;
  }
}

/** What the log keeps of an error. */
export interface ErrorLogFields {
  readonly errorName?: string;
  readonly errorMessage: string;
  readonly errorStack?: string;
}

/**
 * The log fields of an error, without a member that cannot be read. Node.js
 * builds `stack` when it is read, with the message. The token of a callback
 * step is masked: a failed request names its address, and the message also
 * goes into the case, where people read it.
 */
export function errorLogFields(error: Error): ErrorLogFields {
  return { errorName: memberOf(error, 'name'), errorMessage: maskCompletionTokens(thrownText(error)), errorStack: memberOf(error, 'stack') };
}

function memberOf(error: Error, member: 'name' | 'stack'): string | undefined {
  try {
    const value: unknown = error[member];
    return value === undefined ? undefined : maskCompletionTokens(textOf(value));
  } catch {
    return undefined;
  }
}

function textOf(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (value === undefined || value === null) {
    return '';
  }
  return (JSON.stringify(value) as string | undefined) ?? String(value);
}

/** The error a task threw, or one that stands for another value it threw. */
export function toError(thrown: unknown): Error {
  return thrown instanceof Error ? thrown : new Error(thrownText(thrown));
}
