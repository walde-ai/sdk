import type { EventTriggerSource } from '@/sdk/domain/entities/task-invocation';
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
  eventSourceOf,
  isProbeRecord,
  isTriggerQueueRecord,
  queuedMetaOf,
} from './queued-invocation';
import type { SqsRecord } from './queued-invocation';

/** The op a body names, read leniently so a dead letter can name its event; the empty string when none reads. */
function opOf(body: string): string {
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed !== 'object' || parsed === null) {
      return '';
    }
    const op = (parsed as { op?: unknown }).op;
    return typeof op === 'string' ? op : '';
  } catch {
    return '';
  }
}

/** The source of a record the adapter could not decode: the members an event source carries, filled with what the record names. */
function undecodableEventSource(meta: QueuedCompletionMeta): EventTriggerSource<unknown> {
  return Object.freeze({
    kind: 'event',
    triggerId: '',
    name: opOf(meta.body),
    eventId: meta.messageId,
    publishedAt: meta.firstReceivedAt,
    publisher: 'external',
    delivery: meta.receiveCount,
    input: undefined,
  });
}

/**
 * The adapter of the `event` trigger: an application event the site's topic
 * delivered to the Task's event queue, a standard queue, one record per
 * invocation. The trigger id is the runtime's to resolve, against the Task's
 * event triggers, by the event's name. Like the schedule adapter it owns
 * every SQS concept of the event runtime and holds no state.
 */
export class EventInvocationAdapter
  implements IInvocationAdapter<EventTriggerSource<unknown>, Promise<void>, QueuedCompletionMeta>
{
  readonly triggerKind = 'event' as const;

  constructor(private readonly deadLetterForwarder: IDeadLetterForwarder) {}

  canHandle(rawEvent: unknown): boolean {
    return isTriggerQueueRecord(rawEvent, 'event');
  }

  decode(rawEvent: unknown): InvocationDecodeResult<EventTriggerSource<unknown>, QueuedCompletionMeta> {
    const record = rawEvent as SqsRecord;
    const completionMeta = queuedMetaOf(record);
    const now = new Date().toISOString();
    const refused = (source: EventTriggerSource<unknown>, message: string): InvocationDecodeResult<EventTriggerSource<unknown>, QueuedCompletionMeta> => ({
      ok: false,
      event: Object.freeze({ id: completionMeta.messageId, occurredAt: now, source }),
      rejection: { reason: 'malformed-payload', message },
      completionMeta,
    });

    // A probe record is forwarded before decoding, whatever the delivery
    // count: it is never decoded and never an invocation. The rule is the
    // schedule adapter's, so it is one branch to test.
    if (isProbeRecord(record)) {
      return refused(
        undecodableEventSource(completionMeta),
        'The record is the readiness probe of the event triggers and is never an invocation.',
      );
    }

    const decoded = decodeQueuedEnvelope('event', completionMeta.body);
    if (!decoded.ok) {
      // Even a record that is not an envelope names its event when its op
      // could be read, so the dead letter says which event it was.
      return refused(undecodableEventSource(completionMeta), decoded.message);
    }

    const source = eventSourceOf({ envelope: decoded.envelope, meta: completionMeta });
    const invocationEvent = Object.freeze({
      // The publisher's event id, which a handler keeps itself idempotent with.
      id: source.eventId,
      occurredAt: source.publishedAt !== '' ? source.publishedAt : now,
      source,
    });
    return {
      ok: true,
      invocation: { event: invocationEvent, input: source.input },
      completionMeta,
    };
  }

  async complete(params: InvocationCompletionParams<EventTriggerSource<unknown>, QueuedCompletionMeta>): Promise<void> {
    await completeQueuedOutcome(params, 'event', this.deadLetterForwarder);
  }
}
