import type { ITaskLogger, TaskExecution } from '@/sdk/domain/entities/task-context';
import type { WaldeInputIssue } from '@/sdk/domain/entities/task-input';
import type { BaseTriggerSource, TaskInvocation, TaskInvocationEvent, TaskTriggerSource } from '@/sdk/domain/entities/task-invocation';
import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';

/**
 * Why an adapter refused to decode a transport event. `malformed-payload`
 * covers a body the transport carries but that is not a value the runtime
 * can hand to a schema (invalid JSON, a body that is not a string).
 */
export interface InvocationRejection {
  reason: 'malformed-payload';
  message: string;
  issues?: readonly WaldeInputIssue[];
}

/**
 * What `decode` answers: either the transport-decoded invocation with the
 * per-invocation completion metadata, or — even for a malformed payload —
 * the event it could extract, the rejection, and that same metadata.
 */
export type InvocationDecodeResult<
  TSource extends BaseTriggerSource<string, unknown> = TaskTriggerSource,
  TCompletionMeta = unknown,
> =
  | {
      ok: true;
      invocation: TaskInvocation<unknown, TSource>;
      completionMeta: TCompletionMeta;
    }
  | {
      ok: false;
      event: TaskInvocationEvent<TSource>;
      rejection: InvocationRejection;
      completionMeta: TCompletionMeta;
    };

/**
 * What `complete` receives: the outcome of the execution, the event that
 * caused it, the immutable metadata `decode` captured for that invocation,
 * the execution the runtime bound it to, which names the task, and the
 * logger of the invocation. An adapter that writes something of the task's
 * own, as a dead letter, reads the task's name there and logs beside the
 * invocation's own lines; both are absent when a caller completes an
 * invocation outside a runtime.
 */
export interface InvocationCompletionParams<
  TSource extends BaseTriggerSource<string, unknown> = TaskTriggerSource,
  TCompletionMeta = unknown,
> {
  outcome: TaskExecutionOutcome<unknown>;
  event: TaskInvocationEvent<TSource>;
  completionMeta: TCompletionMeta;
  readonly execution?: TaskExecution;
  readonly logger?: ITaskLogger;
}

/**
 * The port between the task runtime and one transport. An adapter recognizes
 * the events of its trigger, decodes one into a normalized invocation, and
 * translates an outcome into what the transport expects.
 *
 * An adapter holds no state: everything one invocation needs — its event and
 * its completion metadata — travels in the values `decode` and `complete`
 * exchange, so overlapping invocations never see each other's data.
 */
export interface IInvocationAdapter<
  TSource extends BaseTriggerSource<string, unknown> = TaskTriggerSource,
  TCompletion = unknown,
  TCompletionMeta = unknown,
> {
  readonly triggerKind: TSource['kind'];

  /** Whether `rawEvent` is a transport event of this adapter's trigger. */
  canHandle(rawEvent: unknown): boolean;

  /** Decode `rawEvent`, extracting the event and the completion metadata even when the payload is malformed. */
  decode(rawEvent: unknown): InvocationDecodeResult<TSource, TCompletionMeta>;

  /** Translate the outcome of an invocation for the transport that carried it. */
  complete(params: InvocationCompletionParams<TSource, TCompletionMeta>): TCompletion;
}
