import type { WaldeInputIssue } from './task-input';

/** The most characters of a tool's answer that reach the model, the limit the harness puts on every tool. */
export const MAX_TOOL_ANSWER_CHARACTERS = 100_000;

/** How one call of a tool ended. `ToolRuntime` answers it, whoever makes the call. */
export type ToolOutcome<TOutput> =
  | {
      readonly kind: 'succeeded';
      /** The value `outputSchema` parsed. */
      readonly output: TOutput;
      readonly durationMs: number;
    }
  /** The input did not match `inputSchema`; the handler never ran. */
  | {
      readonly kind: 'invalid-input';
      readonly message: string;
      readonly issues: readonly WaldeInputIssue[];
    }
  /** The handler returned a value that does not match `outputSchema`. */
  | {
      readonly kind: 'invalid-output';
      readonly message: string;
      readonly issues: readonly WaldeInputIssue[];
    }
  /** The handler threw. */
  | {
      readonly kind: 'failed';
      /** The message of the error, for the developer. */
      readonly message: string;
      readonly error: Error;
      /** What the model may read: the message of a `WaldeToolError`, and a fixed sentence for any other error. */
      readonly shownToModel: string;
      readonly durationMs: number;
    };

/** A failed outcome without its `Error`, which no JSON carries. */
type FailedToolOutcomeDocument = Omit<Extract<ToolOutcome<unknown>, { kind: 'failed' }>, 'error'>;

/** An outcome as plain JSON: what the dev server answers and `walde tool run` prints. */
export type ToolOutcomeDocument =
  | Exclude<ToolOutcome<unknown>, { kind: 'failed' }>
  | FailedToolOutcomeDocument;

export function toolOutcomeDocumentOf(outcome: ToolOutcome<unknown>): ToolOutcomeDocument {
  if (outcome.kind !== 'failed') {
    return outcome;
  }
  const { error: _error, ...document } = outcome;
  return document;
}

/** The answer cut to the limit, with its mark inside the limit so that the harness does not cut it a second time. */
function cutAnswer(text: string): string {
  if (text.length <= MAX_TOOL_ANSWER_CHARACTERS) {
    return text;
  }
  const mark = `\n\n[Output truncated: the result has ${text.length} characters. Ask for less in the next call.]`;
  return `${text.slice(0, MAX_TOOL_ANSWER_CHARACTERS - mark.length)}${mark}`;
}

/** The text the model receives for an outcome. */
export function modelTextOf(outcome: ToolOutcome<unknown> | ToolOutcomeDocument): string {
  switch (outcome.kind) {
    case 'succeeded':
      return cutAnswer(JSON.stringify(outcome.output) ?? 'null');
    case 'invalid-input':
    case 'invalid-output':
      return cutAnswer(`Error: ${outcome.message}`);
    case 'failed':
      return cutAnswer(`Error: ${outcome.shownToModel}`);
    default:
      throw new Error(`Unknown tool outcome kind: ${String((outcome as { kind?: unknown }).kind)}`);
  }
}
