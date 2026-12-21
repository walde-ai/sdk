import type { ScheduleTriggerSource } from '@/sdk/domain/entities/task-invocation';
import type {
  IInvocationAdapter,
  InvocationCompletionParams,
  InvocationDecodeResult,
} from '@/sdk/domain/ports/in/invocation-adapter';
import type { IDeadLetterForwarder } from '@/sdk/domain/ports/out/dead-letter-forwarder';
import {
  QueuedCompletionMeta,
  completeQueuedOutcome,
  decodeQueuedEnvelope,
  isProbeRecord,
  isTriggerQueueRecord,
  queuedMetaOf,
  scheduleSourceOf,
} from './queued-invocation';
import type { SqsRecord } from './queued-invocation';

/** The source of a record the adapter could not decode: the members a schedule source carries, filled with what the record names. */
function undecodableScheduleSource(meta: QueuedCompletionMeta): ScheduleTriggerSource<unknown> {
  return Object.freeze({
    kind: 'schedule',
    triggerId: meta.messageGroupId,
    scheduleName: '',
    scheduledTime: '',
    delivery: meta.receiveCount,
    input: undefined,
  });
}

/**
 * The adapter of the `schedule` trigger: a tick EventBridge Scheduler put on
 * the Task's schedule queue, a FIFO queue, delivered one record per
 * invocation from the message group of the trigger that produced it. It owns
 * every SQS concept of the schedule runtime, so the runtime itself stays
 * free of them, and holds no state: `decode` hands the record's metadata to
 * `complete` in the values they exchange.
 *
 * The trigger id of a tick is its record's message group; the decoded
 * `source.input` is the tick's `data`, which the runtime replaces with the
 * parsed value once the Task's `inputSchema` accepted it. `complete` is the
 * completion table of a queued invocation, and ends with nothing: Lambda
 * acknowledges the record when the handler resolves.
 */
export class ScheduleInvocationAdapter
  implements IInvocationAdapter<ScheduleTriggerSource<unknown>, Promise<void>, QueuedCompletionMeta>
{
  readonly triggerKind = 'schedule' as const;

  constructor(private readonly deadLetterForwarder: IDeadLetterForwarder) {}

  canHandle(rawEvent: unknown): boolean {
    return isTriggerQueueRecord(rawEvent, 'schedule');
  }

  decode(rawEvent: unknown): InvocationDecodeResult<ScheduleTriggerSource<unknown>, QueuedCompletionMeta> {
    const record = rawEvent as SqsRecord;
    const completionMeta = queuedMetaOf(record);
    const now = new Date().toISOString();
    const refused = (source: ScheduleTriggerSource<unknown>, message: string): InvocationDecodeResult<ScheduleTriggerSource<unknown>, QueuedCompletionMeta> => ({
      ok: false,
      event: Object.freeze({ id: completionMeta.messageId, occurredAt: now, source }),
      rejection: { reason: 'malformed-payload', message },
      completionMeta,
    });

    // A probe record is forwarded before decoding, whatever the delivery
    // count: it is never decoded and never an invocation.
    if (isProbeRecord(record)) {
      return refused(
        undecodableScheduleSource(completionMeta),
        'The record is the readiness probe of the event triggers and is never an invocation.',
      );
    }

    const decoded = decodeQueuedEnvelope('schedule', completionMeta.body);
    if (!decoded.ok) {
      return refused(undecodableScheduleSource(completionMeta), decoded.message);
    }

    const source = scheduleSourceOf({ envelope: decoded.envelope, meta: completionMeta });
    const invocationEvent = Object.freeze({
      // The Scheduler execution id of the tick, which a handler keeps itself idempotent with; the record's id when the tick names none.
      id: typeof decoded.envelope.id === 'string' && decoded.envelope.id !== '' ? decoded.envelope.id : completionMeta.messageId,
      occurredAt: source.scheduledTime !== '' ? source.scheduledTime : now,
      source,
    });
    return {
      ok: true,
      invocation: { event: invocationEvent, input: source.input },
      completionMeta,
    };
  }

  async complete(params: InvocationCompletionParams<ScheduleTriggerSource<unknown>, QueuedCompletionMeta>): Promise<void> {
    await completeQueuedOutcome(params, 'schedule', this.deadLetterForwarder);
  }
}
