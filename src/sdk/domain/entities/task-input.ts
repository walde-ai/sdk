import { RAW_REQUEST_SCHEMA_BRAND, type WaldeRawRequest, isRawRequest } from './raw-request';

/**
 * A single issue reported by an input schema validation failure. Structurally
 * mirrors zod's issue shape (v3 and v4): a `path` of property keys locating the
 * offending value and a human-readable `message`.
 */
export interface WaldeInputIssue {
  path: ReadonlyArray<PropertyKey>;
  message: string;
}

/**
 * Structural description of a safe-parse result: either a success carrying the
 * parsed data, or a failure carrying the list of issues.
 */
export interface WaldeInputSchemaResult<TInput> {
  success: boolean;
  data?: TInput;
  error?: { issues: ReadonlyArray<WaldeInputIssue> };
}

/**
 * Structural type describing any schema object that can validate an `unknown`
 * input into a `TInput`. Zod v3 and v4 schemas both satisfy this shape
 * structurally, so the SDK never depends on zod: the safe-parse call always
 * executes against the zod copy installed in the user's cloud package.
 */
export type WaldeInputSchema<TInput> = {
  safeParse(input: unknown): WaldeInputSchemaResult<TInput>;
};

export interface WaldeInputBuilder {
  /** A schema for a Task that takes no input: accepts `undefined` and refuses everything else. */
  none(): WaldeInputSchema<undefined>;
  /** A schema that performs no structural validation and types the input as `unknown`. */
  unknown(): WaldeInputSchema<unknown>;
  /** The input is the HTTP request as it arrived, neither parsed nor validated. Only for a public WaldeApi. */
  rawRequest(): WaldeInputSchema<WaldeRawRequest>;
}

/**
 * The brand of the schema of `WaldeInput.none()`: a step of a workflow whose
 * task carries it reads no field of the state. It is a registered symbol, so
 * a schema is recognized whichever copy of the SDK built it.
 */
export const NO_INPUT_BRAND: unique symbol = Symbol.for('walde.task.input.none');

/** Whether an `inputSchema` is the one of `WaldeInput.none()`. */
export function isNoInputSchema(inputSchema: unknown): boolean {
  return typeof inputSchema === 'object' && inputSchema !== null
    && (inputSchema as Record<symbol, unknown>)[NO_INPUT_BRAND] === true;
}

const NO_INPUT_MESSAGE = 'Expected no input (undefined)';
const NOT_A_RAW_REQUEST_MESSAGE = 'Expected the raw request of a Cloud API; a test builds one with simulateRawRequest() from @walde.ai/sdk/node';

function refused(message: string): WaldeInputSchemaResult<never> {
  return {
    success: false,
    error: { issues: [Object.freeze({ path: Object.freeze([]) as ReadonlyArray<PropertyKey>, message })] },
  };
}

/**
 * Authoring helpers for the `inputSchema` of a Task, so a Task that takes no
 * payload declares one without importing a schema library. They follow the
 * shape of `WaldeEnv` and `WaldeStore.grant()`: a zero-dependency descriptor the
 * platform validates at run time.
 */
export const WaldeInput: WaldeInputBuilder = Object.freeze({
  none(): WaldeInputSchema<undefined> {
    return Object.freeze({
      [NO_INPUT_BRAND]: true as const,
      safeParse(rawInput: unknown): WaldeInputSchemaResult<undefined> {
        if (rawInput === undefined) {
          return { success: true, data: undefined };
        }
        return refused(NO_INPUT_MESSAGE);
      },
    });
  },

  unknown(): WaldeInputSchema<unknown> {
    return Object.freeze({
      safeParse(rawInput: unknown): WaldeInputSchemaResult<unknown> {
        return { success: true, data: rawInput };
      },
    });
  },

  rawRequest(): WaldeInputSchema<WaldeRawRequest> {
    return Object.freeze({
      [RAW_REQUEST_SCHEMA_BRAND]: true as const,
      safeParse(rawInput: unknown): WaldeInputSchemaResult<WaldeRawRequest> {
        return isRawRequest(rawInput) ? { success: true, data: rawInput } : refused(NOT_A_RAW_REQUEST_MESSAGE);
      },
    });
  },
});
