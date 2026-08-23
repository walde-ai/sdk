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

/**
 * Abstract base class for user-defined Walde cloud API handlers.
 *
 * Extend this class in `dev/cloud/src/apis/` to implement a backend function.
 * The concrete input and output types are carried as type parameters and used
 * for type-checking at the call site in the UI via `WaldeApiRegistry`.
 *
 * Every concrete handler MUST declare an `inputSchema`: the platform validates
 * every incoming request body against it before the handler runs (malformed
 * requests are rejected with a typed 400 response and never reach user code).
 * An API that takes no input declares a schema accepting only `undefined`.
 */
export abstract class WaldeApi<TInput, TOutput> {
  abstract readonly inputSchema: WaldeInputSchema<TInput>;
  abstract handler(input: TInput): Promise<TOutput>;
}

/**
 * Augmentable registry interface that maps camelCase API method names to their
 * input/output type pairs.  The CLI manages the augmentation file at
 * `dev/ui/src/walde-cloud-registry.ts`; users must not edit it by hand.
 *
 * @example
 * // auto-managed by `walde api create`
 * declare module '@walde.ai/sdk' {
 *   interface WaldeApiRegistry {
 *     myApi: { input: MyApiInput; output: MyApiOutput };
 *   }
 * }
 */
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface WaldeApiRegistry {}
