import type { UnsuccessfulTaskOutcome } from '@/sdk/domain/entities/task-outcome';

import type { TaskHostContext } from './task-host-context';

/** One invocation of a Lambda several tasks share, as the selector of its transport reads it. */
export interface SharedInvocation {
  readonly triggerKind: string;
  /** The task the transport names, or `undefined` when it names none of the Lambda's tasks. */
  readonly taskName: string | undefined;
  /** The id a refusal is answered and logged under. */
  readonly errorId: string;
  /** What the transport named, for the log line of a refusal. */
  readonly logFields: Readonly<Record<string, string>>;
  /** The transport's answer to an outcome no task produced. */
  complete(outcome: UnsuccessfulTaskOutcome): unknown;
}

/**
 * Chooses which task of a shared Lambda an invocation is for. There is one
 * selector per transport, asked in a fixed order. Each reads only what the
 * transport itself sets, never the caller's input, so a caller cannot choose
 * a task by what it sends.
 */
export interface ISharedInvocationSelector {
  /** The invocation, or `undefined` for an event of another transport. */
  select(rawEvent: unknown, host?: TaskHostContext): SharedInvocation | undefined;
}
