import { stepOutputJson } from './step-output-json';
import type { WaldeInputIssue, WaldeInputSchema } from './task-input';

/**
 * Why a schema gave no answer. It is asynchronous, or it made a value that
 * JSON cannot carry, such as a `BigInt`: no other value corrects these. Or
 * its own code threw, which can depend on the value, but nothing tells such a
 * throw from a defect: a refinement says no by returning false.
 */
export type SchemaFailureCode = 'schema/async' | 'schema/not-json' | 'schema/threw';

/** What a schema makes of a value. */
export type SchemaParse<TValue> =
  | { readonly kind: 'valid'; readonly value: TValue }
  | { readonly kind: 'invalid'; readonly issues: readonly WaldeInputIssue[] }
  | {
      readonly kind: 'failed';
      readonly code: SchemaFailureCode;
      /** The name of the error of `schema/threw`; empty for the others. */
      readonly errorName: string;
      /** For the developer: an error's message can quote the value. */
      readonly text: string;
    };

/** The words both major versions of zod use when a synchronous parse meets a promise. */
const ASYNC_SCHEMA_PATTERN = /synchronous parse/;

const ASYNC_SCHEMA: SchemaParse<never> = Object.freeze({
  kind: 'failed',
  code: 'schema/async',
  errorName: '',
  text: 'The schema has an asynchronous refinement or transform, and the schemas of an agent step are synchronous.',
});

/** The issue of a value JSON cannot carry, such as one that contains itself; null when JSON can. */
export function jsonIssueOf(value: unknown): WaldeInputIssue | null {
  try {
    JSON.stringify(value);
    return null;
  } catch (error) {
    return { path: [], message: messageOf(error) };
  }
}

/**
 * Parses the input or the result of an agent step, which JSON has to carry
 * unchanged, as it does the output of a task that is a step. It never throws:
 * a schema is a project's own code, which can be asynchronous or throw.
 */
export function parseWithSchema<TValue>(schema: WaldeInputSchema<TValue>, value: unknown): SchemaParse<TValue> {
  try {
    const result = schema.safeParse(value);
    if (result instanceof Promise) {
      return ASYNC_SCHEMA;
    }
    if (!result.success) {
      return { kind: 'invalid', issues: result.error?.issues ?? [] };
    }
    const jsonIssue = jsonIssueOf(result.data);
    if (jsonIssue !== null) {
      return { kind: 'failed', code: 'schema/not-json', errorName: '', text: `The schema made a value that JSON cannot carry: ${jsonIssue.message}` };
    }
    const json = stepOutputJson(result.data);
    return json.ok ? { kind: 'valid', value: result.data as TValue } : { kind: 'invalid', issues: [json.issue] };
  } catch (error) {
    return isAsyncError(error) || isAsyncError(errorWithoutCompiler(schema, value))
      ? ASYNC_SCHEMA
      : { kind: 'failed', code: 'schema/threw', errorName: error instanceof Error ? error.name : typeof error, text: `The schema threw: ${messageOf(error)}` };
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAsyncError(error: unknown): boolean {
  return ASYNC_SCHEMA_PATTERN.test(messageOf(error));
}

/**
 * What the parse throws without zod's compiled path, which meets the promise
 * of an asynchronous transform as a `TypeError` that names nothing.
 */
function errorWithoutCompiler(schema: WaldeInputSchema<unknown>, value: unknown): unknown {
  try {
    (schema.safeParse as (value: unknown, params: { readonly jitless: true }) => unknown).call(schema, value, { jitless: true });
    return null;
  } catch (error) {
    return error;
  }
}
