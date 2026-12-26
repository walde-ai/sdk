import type { TaskExecutionOutcome } from './task-outcome';
import type { WaldeInputIssue } from './task-input';

/**
 * The outcome of one run of a trigger, as `walde task run` reports it: the
 * execution outcome of the runtime with its `Error` replaced by the
 * message, so the document is plain JSON. `output` is present when the
 * handler answered one.
 */
export type TriggerOutcomeDocument =
  | { readonly kind: 'succeeded'; readonly durationMs: number; readonly output?: unknown }
  | { readonly kind: 'rejected'; readonly reason: Extract<TaskExecutionOutcome<never>, { kind: 'rejected' }>['reason']; readonly message: string; readonly issues: readonly WaldeInputIssue[] }
  | { readonly kind: 'unauthenticated'; readonly message: string }
  | { readonly kind: 'forbidden'; readonly message: string }
  | { readonly kind: 'misconfigured'; readonly reason: string; readonly message: string }
  | { readonly kind: 'failed'; readonly message: string; readonly durationMs: number };

/** What the trigger route of the dev server answers: the run, its outcome, and where a refusal was dead-lettered. */
export interface TriggerRunDocument {
  /** The name of the task that ran. */
  readonly task: string;
  /** The id of the trigger that was delivered. */
  readonly triggerId: string;
  /** The kind of the trigger that was delivered, as the dev server read it; absent when the server did not say. */
  readonly triggerKind?: 'schedule' | 'event';
  readonly outcome: TriggerOutcomeDocument;
  /** The path, relative to the workspace, of the dead-letter file a refusal was appended to. */
  readonly deadLetter?: string;
}

/**
 * One delivery of a published application event to a task that subscribes
 * to its name, under `walde dev`: the task, the trigger that declares the
 * name, the outcome of the run, and where a refusal was dead-lettered.
 */
export interface LocalEventDelivery {
  /** The name of the task the event was delivered to. */
  readonly task: string;
  /** The id of the task's event trigger that declares the event's name. */
  readonly triggerId: string;
  /** The outcome of the run, the outcome document of a trigger run. */
  readonly outcome: TriggerOutcomeDocument;
  /** The path, relative to the workspace, of the dead-letter file a refusal was appended to. */
  readonly deadLetter?: string;
}

/** A run of a workflow that an event started under `walde dev`. */
export interface LocalEventStartedRun {
  readonly workflow: string;
  /** The number of the case that the run belongs to. */
  readonly caseReference: number;
}

/** What the event route of the dev server answers: the id of the publication and one delivery per subscribed task, in task name order. */
export interface LocalEventDispatchDocument {
  /** The id the publication was minted: the event id every delivered handler reads. */
  readonly eventId: string;
  readonly delivered: readonly LocalEventDelivery[];
  /** The runs that the event started. Absent when it started none. */
  readonly started?: readonly LocalEventStartedRun[];
}

/** The exit code the outcome asks for: 0 when the Task succeeded, 1 otherwise. */
export function triggerRunExitCodeOf(outcome: TriggerOutcomeDocument): number {
  return outcome.kind === 'succeeded' ? 0 : 1;
}

/**
 * The document of an outcome: every member but the `Error`, which no JSON
 * carries, and the `output` of a success when the handler answered one.
 */
export function triggerOutcomeDocumentOf(outcome: TaskExecutionOutcome<unknown>): TriggerOutcomeDocument {
  switch (outcome.kind) {
    case 'succeeded':
      return outcome.output === undefined
        ? { kind: 'succeeded', durationMs: outcome.durationMs }
        : { kind: 'succeeded', durationMs: outcome.durationMs, output: outcome.output };
    case 'rejected':
      return { kind: 'rejected', reason: outcome.reason, message: outcome.message, issues: outcome.issues.map((issue) => ({ path: [...issue.path], message: issue.message })) };
    case 'unauthenticated':
      return { kind: 'unauthenticated', message: outcome.message };
    case 'forbidden':
      return { kind: 'forbidden', message: outcome.message };
    case 'misconfigured':
      return { kind: 'misconfigured', reason: outcome.reason, message: outcome.message };
    case 'failed':
      return { kind: 'failed', message: outcome.message, durationMs: outcome.durationMs };
    default:
      throw new Error(`Unknown task execution outcome kind: ${String((outcome as { kind?: unknown }).kind)}`);
  }
}
