import {
  TRIGGER_INVOCATION_MARKER,
  TRIGGER_INVOCATION_V1_API_VERSION,
  type TriggerInvocationV1,
  type TriggerResultV1,
} from '@/sdk/contracts/triggered-run/v1/trigger-invocation-v1';
import type { EventTriggerSource, ScheduleTriggerSource } from '@/sdk/domain/entities/task-invocation';
import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';
import type { IInvocationAdapter, InvocationCompletionParams, InvocationDecodeResult } from '@/sdk/domain/ports/in/invocation-adapter';
import type { QueuedCompletionMeta, SqsRecord } from './queued-invocation';

/** What the result of an attempt is built from. */
export interface TriggeredRunCompletionMeta {
  readonly attemptId: string;
  /** When the platform stops the handler, in epoch milliseconds. */
  readonly deadline: number;
}

/** The queue adapter of one kind, which decodes a record without waiting for anything. */
interface QueueAdapter<TSource extends ScheduleTriggerSource<unknown> | EventTriggerSource<unknown>>
  extends IInvocationAdapter<TSource, Promise<void>, QueuedCompletionMeta> {
  decode(rawEvent: unknown): InvocationDecodeResult<TSource, QueuedCompletionMeta>;
}

/**
 * The adapter of a tick or an event that reaches a job in a container. It
 * reads the message as the queue adapter of the same kind does, so a handler
 * sees what it would see in a Lambda. It answers a result instead of settling
 * a queue: the platform holds the message, repeats a failure and writes the
 * dead letter (docs/api/triggered-runs.md).
 */
export class TriggeredRunInvocationAdapter<TSource extends ScheduleTriggerSource<unknown> | EventTriggerSource<unknown>>
  implements IInvocationAdapter<TSource, TriggerResultV1, TriggeredRunCompletionMeta>
{
  readonly triggerKind: TSource['kind'];

  /** @param queued the adapter that decodes a record of the same kind */
  constructor(private readonly queued: QueueAdapter<TSource>) {
    this.triggerKind = queued.triggerKind;
  }

  canHandle(rawEvent: unknown): boolean {
    if (typeof rawEvent !== 'object' || rawEvent === null) {
      return false;
    }
    const invocation = rawEvent as Partial<TriggerInvocationV1>;
    return invocation.waldeInvocation === TRIGGER_INVOCATION_MARKER && invocation.kind === this.triggerKind;
  }

  decode(rawEvent: unknown): InvocationDecodeResult<TSource, TriggeredRunCompletionMeta> {
    const invocation = rawEvent as TriggerInvocationV1;
    const completionMeta = { attemptId: invocation.attemptId, deadline: Date.parse(invocation.deadline) };
    return { ...this.queued.decode(recordOf(invocation)), executionId: invocation.executionId, completionMeta };
  }

  complete(params: InvocationCompletionParams<TSource, TriggeredRunCompletionMeta>): TriggerResultV1 {
    const { outcome, completionMeta } = params;
    const { attemptId } = completionMeta;
    return { apiVersion: TRIGGER_INVOCATION_V1_API_VERSION, attemptId, ...resultOf({ outcome, isLate: Date.now() >= completionMeta.deadline }) };
  }
}

/** The record that Lambda would have delivered for the message. */
function recordOf(invocation: TriggerInvocationV1): SqsRecord {
  const { message, delivery, firstReceivedAt } = invocation;
  return {
    messageId: message.messageId,
    body: message.body,
    eventSource: 'aws:sqs',
    eventSourceARN: message.queueArn,
    attributes: {
      ApproximateReceiveCount: String(delivery),
      ApproximateFirstReceiveTimestamp: String(Date.parse(firstReceivedAt)),
      ...(message.messageGroupId === null ? {} : { MessageGroupId: message.messageGroupId }),
    },
    messageAttributes: Object.fromEntries(Object.entries(message.attributes).map(([name, stringValue]) => [name, { stringValue, dataType: 'String' }])),
  };
}

/** @param input.isLate whether the handler ended after its time limit: it failed because it was told to stop */
function resultOf(input: { readonly outcome: TaskExecutionOutcome<unknown>; readonly isLate: boolean }): Pick<TriggerResultV1, 'outcome' | 'error'> {
  const { outcome, isLate } = input;
  switch (outcome.kind) {
    case 'succeeded':
      return { outcome: 'succeeded', error: null };
    case 'rejected':
      return { outcome: 'refused', error: { code: 'invalid-input', message: outcome.message } };
    case 'misconfigured':
      return outcome.reason === 'unauthorized-trigger'
        ? { outcome: 'refused', error: { code: 'trigger-not-declared', message: outcome.message } }
        : { outcome: 'failed', error: { code: 'misconfigured', message: outcome.message } };
    case 'failed':
      return { outcome: 'failed', error: { code: isLate ? 'task-timeout' : 'handler-error', message: outcome.message } };
    case 'unauthenticated':
    case 'forbidden':
      // A handler throws `WaldeForbiddenError` like any other error.
      return { outcome: 'failed', error: { code: 'handler-error', message: outcome.message } };
  }
}
