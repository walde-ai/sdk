/**
 * Why a record delivered to a Task through one of its queues goes to the
 * dead-letter queue instead of running. The four values are the contract of
 * the `WaldeRejection` attribute between the runtime that forwards a record,
 * the deploy that reads the dead-letter queue, and the operator commands.
 */
export type DeadLetterRejection =
  /** The payload failed the Task's `inputSchema`. */
  | 'invalid-input'
  /** The body is not an envelope of the trigger's class. */
  | 'malformed-payload'
  /** The Task declares no trigger for the record's message group or event name. */
  | 'trigger-not-declared'
  /** The record is the readiness probe of the event triggers, never an invocation. */
  | 'probe';

/**
 * The message attributes a dead letter carries, written by the forwarder and
 * read by the deploy and by the operator commands.
 */
export const DEAD_LETTER_ATTRIBUTES: Readonly<Record<'rejection' | 'rejectionMessage' | 'task' | 'trigger' | 'executionId' | 'firstReceivedAt' | 'probe', string>> = Object.freeze({
  rejection: 'WaldeRejection',
  rejectionMessage: 'WaldeRejectionMessage',
  task: 'WaldeTask',
  trigger: 'WaldeTrigger',
  executionId: 'WaldeExecutionId',
  firstReceivedAt: 'WaldeFirstReceivedAt',
  probe: 'WaldeProbe',
});

/** A dead letter's `WaldeRejectionMessage` is cut to this many characters. */
export const DEAD_LETTER_MESSAGE_MAX_CHARACTERS = 1024;

/** One record on its way to the dead-letter queue of the queue it came from. */
export interface DeadLetterForward {
  /** The record's body, verbatim: what the publisher or the platform wrote. */
  readonly body: string;
  /** The ARN of the execution queue the record came from, which names its region, its account and its own name. */
  readonly queueArn: string;
  /** The region of the queue the record came from. */
  readonly region: string;
  /** The name of the queue the record came from: the execution queue, whose dead-letter queue is derived from it. */
  readonly queueName: string;
  readonly rejection: DeadLetterRejection;
  /** Why the record was not run, at most 1,024 characters. */
  readonly message: string;
  /** The name of the task the record was delivered to. */
  readonly taskName: string;
  /** The trigger id of the record, or `event:<name>` for an event no trigger of the task declares. */
  readonly trigger: string;
  /** The id of the execution the record would have had: the publication's id. */
  readonly executionId: string;
  /** When SQS first delivered the record, ISO 8601. */
  readonly firstReceivedAt: string;
  /** The nonce of a probe record; absent on any other. */
  readonly probe?: string;
  /** The message group of a record of a FIFO queue; absent on a standard queue. */
  readonly messageGroupId?: string;
}

/**
 * The port the completion of a queued invocation needs: it moves a record
 * the Task will not run to the dead-letter queue of its queue. The runtime
 * awaits `forward` and acknowledges the record only once it resolved, so a
 * failed forward throws and the record returns to its queue to be forwarded
 * again.
 */
export interface IDeadLetterForwarder {
  forward(letter: DeadLetterForward): Promise<void>;
}
