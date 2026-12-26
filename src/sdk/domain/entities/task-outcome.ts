import type { WaldeInputIssue } from './task-input';

/** Why a connector's tool failed after its handler started. */
export type ConnectorToolFailureReason = 'handler-threw' | 'invalid-output' | 'output-too-large' | 'secret-in-output';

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
      /**
       * `changed-value` happens on a connector's tool alone: its `inputSchema` changed a parameter that has a limit.
       * `not-started` happens on a step alone: its deadline had passed, or its input or its environment could not be loaded.
       */
      reason: 'malformed-payload' | 'invalid-input' | 'changed-value' | 'not-started';
      message: string;
      issues: readonly WaldeInputIssue[];
    }
  /** The Task cannot run as configured: no schema, an invalid environment, a trigger it does not declare, an event no adapter recognizes, or a callback step without its token. The handler never ran. */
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
  /** `handler(input)` threw at run time, or a connector's tool or a step returned a result that is refused. */
  | {
      kind: 'failed';
      /** Set for a connector's tool, and `invalid-output` for a step. */
      reason?: ConnectorToolFailureReason;
      error: Error;
      message: string;
      durationMs: number;
    };

/** An outcome without an output. */
export type UnsuccessfulTaskOutcome = Exclude<TaskExecutionOutcome<never>, { kind: 'succeeded' }>;
