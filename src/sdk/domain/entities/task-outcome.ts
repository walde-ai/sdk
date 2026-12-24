import type { WaldeInputIssue } from './task-input';

/**
 * The outcome of one execution, whatever the trigger that caused it. The
 * runtime produces it and the invocation adapter translates it for its
 * transport, so no HTTP status or retry policy lives here.
 */
export type TaskExecutionOutcome<TOutput> =
  /** `handler(input)` resolved normally. */
  | {
      kind: 'succeeded';
      output: TOutput;
      durationMs: number;
    }
  /** The transport payload was malformed or the input failed `inputSchema`; the handler never ran. */
  | {
      kind: 'rejected';
      reason: 'malformed-payload' | 'invalid-input';
      message: string;
      issues: readonly WaldeInputIssue[];
    }
  /** The Task cannot run as configured: no schema, an invalid environment, a trigger it does not declare, or an event no adapter recognizes. The handler never ran. */
  | {
      /** The caller presented no valid session for a Task whose `auth` requires one. */
      kind: 'unauthenticated';
      message: string;
    }
  | {
      /** The verified caller is not allowed to run the Task, by its `auth` rule or by the handler. */
      kind: 'forbidden';
      message: string;
    }
  | {
      kind: 'misconfigured';
      reason: 'missing-input-schema' | 'invalid-environment' | 'invalid-auth' | 'unauthorized-trigger' | 'unmatched-invocation' | 'unknown-route';
      message: string;
      error: Error;
    }
  /** `handler(input)` threw at run time. */
  | {
      kind: 'failed';
      error: Error;
      message: string;
      durationMs: number;
    };
