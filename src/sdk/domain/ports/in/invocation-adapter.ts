import type { CollectedCasePosts } from '@/sdk/domain/entities/case/step-post';
import type { ITaskLogger, TaskExecution } from '@/sdk/domain/entities/task-context';
import type { WaldeInputIssue } from '@/sdk/domain/entities/task-input';
import type { BaseTriggerSource, TaskInvocation, TaskInvocationEvent, TaskTriggerSource } from '@/sdk/domain/entities/task-invocation';
import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';
import type { StepTimeout } from '@/sdk/domain/entities/step-timeout';
import type { CompletionTokenGrant } from '@/sdk/domain/entities/workflow/completion-token';
import type { StepCaseFilesAccess } from '@/sdk/domain/ports/out/step-case-files';

import type { TaskHostContext } from './task-host-context';

/**
 * Why an adapter refused to decode a transport event. `malformed-payload`
 * covers a body the transport carries but that is not a value the runtime
 * can hand to a schema (invalid JSON, a body that is not a string);
 * `not-started` an input that the transport stores elsewhere and that could
 * not be fetched.
 */
export interface InvocationRejection {
  reason: 'malformed-payload' | 'not-started';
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
      /** The id of the execution, when it is not the event's: a job runs one event in several containers. */
      executionId?: string;
      /** The task the transport names, when it names one. The runtime runs no other. */
      taskName?: string;
      /** The timeout of a step that has one. The runtime waits no longer for the handler. */
      stepTimeout?: StepTimeout;
      /** The token that a callback step passes on. It is secret, so it is no part of the event, which the runtime logs. */
      completionToken?: CompletionTokenGrant;
      /** Where a step asks for the files of its case, and the token for it. No part of the event for the same reason. */
      caseFiles?: StepCaseFilesAccess;
      completionMeta: TCompletionMeta;
    }
  | {
      ok: false;
      event: TaskInvocationEvent<TSource>;
      executionId?: string;
      taskName?: string;
      rejection: InvocationRejection;
      completionMeta: TCompletionMeta;
    };

/** What the runtime knows of a handler that ran: when it began and ended, ISO 8601 in UTC with milliseconds, and what it posted. */
export interface HandlerRun {
  readonly startedAt: string;
  readonly endedAt: string;
  /** Whether its signal had fired by then because the time was over. */
  readonly timedOut: boolean;
  /** What it posted to the case by then. Only the adapter of a step sends it on. */
  readonly casePosts: CollectedCasePosts;
}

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
  /** What ran the invocation; absent when the caller of the runtime gave none. */
  readonly host?: TaskHostContext;
  /** Absent when the handler did not run. */
  readonly handlerRun?: HandlerRun;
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

  /**
   * Decode `rawEvent`, extracting the event and the completion metadata even when the payload is malformed.
   * An adapter that fetches a part of the event asks `host` how long it may take.
   */
  decode(rawEvent: unknown, host?: TaskHostContext): InvocationDecodeResult<TSource, TCompletionMeta> | Promise<InvocationDecodeResult<TSource, TCompletionMeta>>;

  /** Translate the outcome of an invocation for the transport that carried it. */
  complete(params: InvocationCompletionParams<TSource, TCompletionMeta>): TCompletion;
}
