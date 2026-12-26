import { MAX_STEP_OUTPUT_DEPTH } from './step-limits';
import type { WaldeInputIssue } from './task-input';

/** The JSON text of an output, or why it has none. An issue names a field and a rule, never a value. */
export type StepOutputJson =
  | { readonly ok: true; readonly body: string }
  | { readonly ok: false; readonly issue: WaldeInputIssue };

/** Ends `JSON.stringify` at the first value that it would change or that the engine refuses. */
class RefusedOutput extends Error {
  constructor(readonly issue: WaldeInputIssue) {
    super(issue.message);
    this.name = 'RefusedOutput';
  }
}

/**
 * The output of a step as JSON. A number that is not finite is refused,
 * because JSON writes `null` for it and the step would count as a success with
 * another value. So is an output with more levels than the engine stores.
 */
export function stepOutputJson(output: unknown): StepOutputJson {
  try {
    const body = JSON.stringify(output, inspector()) as string | undefined;
    return body === undefined ? notJson() : { ok: true, body };
  } catch (error) {
    // The error of `JSON.stringify` can repeat the value.
    return error instanceof RefusedOutput ? { ok: false, issue: error.issue } : notJson();
  }
}

function notJson(): StepOutputJson {
  return { ok: false, issue: { path: [], message: 'cannot be written as JSON' } };
}

/** A replacer that changes nothing. `JSON.stringify` calls it for every value, after `toJSON`, with the object around the value as `this`. */
function inspector(): (this: unknown, key: string, value: unknown) => unknown {
  /** The objects around the value, from the outermost one, each with its own key. */
  const around: { readonly value: unknown; readonly key: string }[] = [];
  return function inspect(this: unknown, key: string, value: unknown): unknown {
    while (around.length > 0 && around[around.length - 1].value !== this) {
      around.pop();
    }
    if (typeof value === 'number' && !Number.isFinite(value)) {
      // The key of the output itself is empty and names no field.
      const path = [...around.map((holder) => holder.key), key].slice(1);
      throw new RefusedOutput({ path, message: 'must be a finite number' });
    }
    if (typeof value === 'object' && value !== null) {
      around.push({ value, key });
      if (around.length > MAX_STEP_OUTPUT_DEPTH) {
        throw new RefusedOutput({ path: [], message: `is nested more than ${MAX_STEP_OUTPUT_DEPTH} levels deep` });
      }
    }
    return value;
  };
}
