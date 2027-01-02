import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { EVENT_ENVELOPE_VERSION } from '@/sdk/domain/entities/walde-cloud-event';
import {
  QueuedCompletionMeta,
  completeQueuedOutcome,
  deadLetterMessageOf,
  deadLetterQueueNameOf,
  deadLetterQueueUrlOf,
  deadLetterTriggerOf,
  decodeQueuedEnvelope,
  isProbeRecord,
  isTriggerQueueArn,
  isTriggerQueueRecord,
  probeOf,
  queuedMetaOf,
  unwrapSqsEvent,
} from '../queued-invocation';
import { RecordingDeadLetterForwarder } from '../task-testing';
import { EVENT_QUEUE_ARN, SCHEDULE_QUEUE_ARN, STEM, eventEnvelope, eventRecord, scheduleRecord, sqsEvent, tickEnvelope } from './queued-fixtures';

/** The shared decode and completion of the two queued adapters (spec issues/2026-12-15-scheduled-event-triggers, part 1). */
describe('the queue a record came from', () => {
  it('recognizes the ARN of a task\'s execution queues and tells the two kinds apart, with the stem that names the task', () => {
    expect(isTriggerQueueArn(SCHEDULE_QUEUE_ARN)).toEqual({ kind: 'schedule', stem: STEM });
    expect(isTriggerQueueArn(EVENT_QUEUE_ARN)).toEqual({ kind: 'event', stem: STEM });
  });

  it('recognizes no other ARN: a dead-letter or undelivered queue, another service, a queue of another naming, a malformed ARN', () => {
    for (const arn of [
      `arn:aws:sqs:eu-central-1:123456789012:${STEM}-schedules-dlq.fifo`,
      `arn:aws:sqs:eu-central-1:123456789012:${STEM}-schedules-undelivered`,
      `arn:aws:sqs:eu-central-1:123456789012:${STEM}-events-dlq`,
      'arn:aws:sns:eu-central-1:123456789012:k3v9q2m7xw1p0zr8t4yb-events',
      'arn:aws:sqs:eu-central-1:123456789012:walde-notification-events',
      `arn:aws:sqs:eu-central-1:123456789012:${STEM}-Events`,
      `arn:aws:sqs:eu-central-1:123456789012:${STEM}X-events`,
      'not-an-arn', undefined, null, 42,
    ]) {
      expect(isTriggerQueueArn(arn)).toBeNull();
    }
  });

  it('recognizes a record by its event source and its queue, for its kind alone', () => {
    expect(isTriggerQueueRecord(scheduleRecord(), 'schedule')).toBe(true);
    expect(isTriggerQueueRecord(scheduleRecord(), 'event')).toBe(false);
    expect(isTriggerQueueRecord(eventRecord(), 'event')).toBe(true);
    expect(isTriggerQueueRecord(eventRecord(), 'schedule')).toBe(false);
    expect(isTriggerQueueRecord({ eventSource: 'aws:sqs', eventSourceARN: SCHEDULE_QUEUE_ARN }, 'schedule')).toBe(true);
    expect(isTriggerQueueRecord({ eventSource: 'aws:s3', eventSourceARN: SCHEDULE_QUEUE_ARN }, 'schedule')).toBe(false);
    expect(isTriggerQueueRecord(null, 'schedule')).toBe(false);
  });
});

describe('a probe record', () => {
  it('is told by its WaldeProbe message attribute, in the shape Lambda writes a string attribute', () => {
    const probe = scheduleRecord({ probe: 'nonce-7f3c' });
    expect(isProbeRecord(probe as never)).toBe(true);
    expect(probeOf(probe as never)).toBe('nonce-7f3c');
  });

  it('is no probe without the attribute, or with one that is not a string', () => {
    expect(isProbeRecord(scheduleRecord() as never)).toBe(false);
    const binary = scheduleRecord();
    binary.messageAttributes = { WaldeProbe: { binaryValue: new Uint8Array([1]), dataType: 'Binary' } };
    expect(isProbeRecord(binary as never)).toBe(false);
    expect(probeOf({} as never)).toBe('');
  });
});

describe('unwrapSqsEvent', () => {
  it('answers the one record of an SQS event', () => {
    const record = scheduleRecord();
    expect(unwrapSqsEvent(sqsEvent(record))).toBe(record);
  });

  it('throws a configuration error for an event with more records than one, or none: none of them may be acknowledged unprocessed', () => {
    expect(() => unwrapSqsEvent(sqsEvent(scheduleRecord(), scheduleRecord()))).toThrow(WaldeConfigurationError);
    expect(() => unwrapSqsEvent(sqsEvent(scheduleRecord(), scheduleRecord()))).toThrow(/2 records; the platform creates a task's event source mappings with a batch size of 1/);
    expect(() => unwrapSqsEvent(sqsEvent())).toThrow(WaldeConfigurationError);
    expect(() => unwrapSqsEvent(sqsEvent())).toThrow(/0 records/);
    expect(() => unwrapSqsEvent({ httpMethod: 'GET' })).toThrow(WaldeConfigurationError);
  });
});

describe('queuedMetaOf', () => {
  it('captures what the completion needs: the queue, the body verbatim, the delivery count, the first delivery, the group and the probe', () => {
    const meta = queuedMetaOf(scheduleRecord({ body: tickEnvelope(), messageGroupId: 'poll', receiveCount: 3 }) as never);

    expect(meta).toEqual({
      queueArn: SCHEDULE_QUEUE_ARN,
      region: 'eu-central-1',
      queueName: `${STEM}-schedules.fifo`,
      messageId: 'msg-1',
      body: tickEnvelope(),
      receiveCount: 3,
      firstReceivedAt: new Date(1765874403511).toISOString(),
      messageGroupId: 'poll',
      probe: '',
    });
    expect(Object.isFrozen(meta)).toBe(true);
  });

  it('reads the delivery count as at least one, the first delivery from the send when SQS names none, and an empty group on a standard queue', () => {
    const event = eventRecord({ body: eventEnvelope(), receiveCount: 0 });
    delete (event.attributes as Record<string, unknown>).ApproximateFirstReceiveTimestamp;
    const meta = queuedMetaOf(event as never);
    expect(meta.receiveCount).toBe(1);
    expect(meta.firstReceivedAt).toBe(new Date(1765874402511).toISOString());
    expect(meta.messageGroupId).toBe('');
    expect(meta.probe).toBe('');
  });

  it('refuses a record that came from no execution queue', () => {
    expect(() => queuedMetaOf({ eventSourceARN: 'arn:aws:sqs:eu-central-1:1:other' } as never)).toThrow(/did not come from one of a task's execution queues/);
  });
});

describe('decodeQueuedEnvelope', () => {
  it('reads a tick of the schedule kind and an application event of the event kind, data included or absent', () => {
    expect(decodeQueuedEnvelope('schedule', tickEnvelope())).toEqual({ ok: true, envelope: expect.objectContaining({ op: 'walde.schedule.tick', source: 'nightly', id: 'd32c5kddcf5bb8c3' }) });
    expect(decodeQueuedEnvelope('schedule', tickEnvelope({ data: undefined }))).toMatchObject({ ok: true });
    expect(decodeQueuedEnvelope('event', eventEnvelope())).toEqual({ ok: true, envelope: expect.objectContaining({ op: 'lead.created', source: 'submit-lead' }) });
    expect(decodeQueuedEnvelope('event', JSON.stringify({ version: EVENT_ENVELOPE_VERSION, op: 'x.y', target: 'site:s' }))).toMatchObject({ ok: true });
  });

  it('answers malformed-payload for a body that is not the envelope: not JSON, not an object, another version, no op', () => {
    for (const body of ['not json', '[1,2]', '"a string"', 'null', '42', JSON.stringify({ op: 'walde.schedule.tick' }), JSON.stringify({ version: '1999-01-01', op: 'walde.schedule.tick' }), JSON.stringify({ version: EVENT_ENVELOPE_VERSION, op: 7 })]) {
      expect(decodeQueuedEnvelope('schedule', body)).toMatchObject({ ok: false });
      expect(decodeQueuedEnvelope('event', body)).toMatchObject({ ok: false });
    }
    expect(decodeQueuedEnvelope('schedule', 'not json')).toEqual({ ok: false, message: 'The record body is not JSON.' });
    expect(decodeQueuedEnvelope('schedule', '[1]')).toEqual({ ok: false, message: 'The record body is not a JSON object.' });
  });

  it('reads the events of the platform that a task may subscribe to', () => {
    for (const op of ['walde.whatsapp.message', 'walde.whatsapp.status', 'walde.stripe.checkout.session.completed']) {
      expect(decodeQueuedEnvelope('event', eventEnvelope({ op, source: 'walde' }))).toMatchObject({ ok: true, envelope: { op } });
    }
    for (const op of ['walde.whatsapp', 'walde.whatsapp.other', 'walde.stripe.payout.paid', 'walde.probe']) {
      expect(decodeQueuedEnvelope('event', eventEnvelope({ op }))).toMatchObject({ ok: false, message: expect.stringContaining('reserved "walde." namespace') });
    }
  });

  it('answers malformed-payload for an op that is not of the adapter\'s class: a tick is no event, an event is no tick', () => {
    expect(decodeQueuedEnvelope('schedule', eventEnvelope())).toEqual({ ok: false, message: 'The envelope\'s op "lead.created" is not a schedule tick.' });
    expect(decodeQueuedEnvelope('event', tickEnvelope())).toEqual({
      ok: false,
      message: 'The envelope\'s op "walde.schedule.tick" belongs to the platform\'s reserved "walde." namespace and is not an application event.',
    });
    expect(decodeQueuedEnvelope('event', eventEnvelope({ op: 'notification.admin' }))).toMatchObject({ ok: false, message: expect.stringContaining('reserved "notification." namespace') });
    expect(decodeQueuedEnvelope('event', eventEnvelope({ op: 'Lead.Created' }))).toMatchObject({ ok: false, message: expect.stringContaining('is not an application event name') });
  });

  it('refuses a tick that names no site target, and data that is not a JSON object or that exceeds 64 KiB', () => {
    expect(decodeQueuedEnvelope('schedule', tickEnvelope({ target: 'tenant:7f3c2a' }))).toEqual({ ok: false, message: 'The schedule tick names no site target.' });
    expect(decodeQueuedEnvelope('schedule', tickEnvelope({ data: [1] }))).toEqual({ ok: false, message: 'The envelope\'s data is not a JSON object.' });
    expect(decodeQueuedEnvelope('event', eventEnvelope({ data: 'x' }))).toMatchObject({ ok: false });
    expect(decodeQueuedEnvelope('event', eventEnvelope({ data: { blob: 'x'.repeat(70 * 1024) } }))).toEqual({ ok: false, message: 'The envelope\'s data exceeds 65536 bytes.' });
    expect(decodeQueuedEnvelope('event', eventEnvelope({ data: { blob: 'x'.repeat(60 * 1024) } }))).toMatchObject({ ok: true });
  });
});

describe('the dead-letter queue of an execution queue', () => {
  it('is derived from the execution queue\'s name, with .fifo kept last', () => {
    expect(deadLetterQueueNameOf(`${STEM}-schedules.fifo`)).toBe(`${STEM}-schedules-dlq.fifo`);
    expect(deadLetterQueueNameOf(`${STEM}-events`)).toBe(`${STEM}-events-dlq`);
    expect(() => deadLetterQueueNameOf(`${STEM}-schedules-dlq.fifo`)).toThrow(/is not the name of a task's execution queue/);
  });

  it('has the URL SQS forms from the region, the account and the name, read off the execution queue\'s ARN', () => {
    expect(deadLetterQueueUrlOf({ queueArn: SCHEDULE_QUEUE_ARN, queueName: `${STEM}-schedules.fifo` })).toBe(`https://sqs.eu-central-1.amazonaws.com/123456789012/${STEM}-schedules-dlq.fifo`);
    expect(deadLetterQueueUrlOf({ queueArn: EVENT_QUEUE_ARN, queueName: `${STEM}-events` })).toBe(`https://sqs.eu-central-1.amazonaws.com/123456789012/${STEM}-events-dlq`);
  });
});

describe('deadLetterTriggerOf', () => {
  it('names the trigger id of a tick, and event:<name> for an event, whose trigger the task does not declare', () => {
    const meta = queuedMetaOf(eventRecord() as never);
    expect(deadLetterTriggerOf('schedule', { ...meta, messageGroupId: 'nightly' }, { kind: 'schedule', triggerId: 'nightly' })).toBe('nightly');
    expect(deadLetterTriggerOf('event', meta, { kind: 'event', triggerId: '', name: 'lead.created' })).toBe('event:lead.created');
    expect(deadLetterTriggerOf('schedule', { ...meta, messageGroupId: 'poll' }, { kind: 'schedule' })).toBe('poll');
  });
});

describe('deadLetterMessageOf', () => {
  it('keeps a message whole and cuts one over 1,024 characters', () => {
    expect(deadLetterMessageOf('short')).toBe('short');
    const cut = deadLetterMessageOf('x'.repeat(2000));
    expect(cut).toHaveLength(1024);
    expect(cut.endsWith('…')).toBe(true);
  });
});

describe('completeQueuedOutcome: the completion table of a queued invocation', () => {
  const execution = { id: 'exec-1', taskName: 'sync-crm', taskKind: 'task' as const };
  const event = (source: Record<string, unknown>) => ({ id: 'exec-1', occurredAt: '2026-12-16T09:14:02.511Z', source }) as never;
  const paramsOf = (outcome: Record<string, unknown>, meta: Partial<QueuedCompletionMeta> = {}, source: Record<string, unknown> = { kind: 'event', triggerId: '', name: 'lead.created' }) => ({
    outcome: outcome as never,
    event: event(source),
    completionMeta: { ...queuedMetaOf(eventRecord({ body: eventEnvelope() }) as never), ...meta },
    execution,
  });

  it('does nothing on a success: the record is acknowledged and deleted', async () => {
    const forwarder = new RecordingDeadLetterForwarder();
    await completeQueuedOutcome(paramsOf({ kind: 'succeeded', output: 1, durationMs: 2 }), 'event', forwarder);
    expect(forwarder.forwards).toEqual([]);
  });

  it('forwards a rejected record with the record\'s body verbatim and the attributes of its rejection, then resolves', async () => {
    const forwarder = new RecordingDeadLetterForwarder();
    await completeQueuedOutcome(paramsOf({ kind: 'rejected', reason: 'invalid-input', message: 'Invalid input: leadId: expected a string', issues: [] }), 'event', forwarder);

    expect(forwarder.forwards).toEqual([{
      body: eventEnvelope(),
      queueArn: EVENT_QUEUE_ARN,
      region: 'eu-central-1',
      queueName: `${STEM}-events`,
      rejection: 'invalid-input',
      message: 'Invalid input: leadId: expected a string',
      taskName: 'sync-crm',
      trigger: 'event:lead.created',
      executionId: 'exec-1',
      firstReceivedAt: new Date(1765874403511).toISOString(),
    }]);
    await completeQueuedOutcome(paramsOf({ kind: 'rejected', reason: 'malformed-payload', message: 'The record body is not JSON.', issues: [] }), 'event', forwarder);
    expect(forwarder.forwards[1]).toMatchObject({ rejection: 'malformed-payload' });
  });

  it('forwards a tick of a FIFO queue with its message group', async () => {
    const forwarder = new RecordingDeadLetterForwarder();
    await completeQueuedOutcome(
      paramsOf({ kind: 'rejected', reason: 'invalid-input', message: 'nope', issues: [] }, { queueArn: SCHEDULE_QUEUE_ARN, queueName: `${STEM}-schedules.fifo`, messageGroupId: 'nightly' }, { kind: 'schedule', triggerId: 'nightly' }),
      'schedule',
      forwarder,
    );
    expect(forwarder.forwards).toEqual([expect.objectContaining({ queueArn: SCHEDULE_QUEUE_ARN, trigger: 'nightly', messageGroupId: 'nightly' })]);
    // A record of a standard queue carries no message group, and its dead letter names none.
    await completeQueuedOutcome(paramsOf({ kind: 'rejected', reason: 'invalid-input', message: 'nope', issues: [] }), 'event', forwarder);
    expect('messageGroupId' in forwarder.forwards[1]).toBe(false);
  });

  it('forwards a record of a trigger the task does not declare as trigger-not-declared, naming the group or the event', async () => {
    const forwarder = new RecordingDeadLetterForwarder();
    const error = new WaldeConfigurationError('does not declare an event trigger for the event "lead.updated"');
    await completeQueuedOutcome(paramsOf({ kind: 'misconfigured', reason: 'unauthorized-trigger', message: error.message, error }, {}, { kind: 'event', triggerId: '', name: 'lead.updated' }), 'event', forwarder);
    expect(forwarder.forwards[0]).toMatchObject({ rejection: 'trigger-not-declared', trigger: 'event:lead.updated', body: eventEnvelope() });

    await completeQueuedOutcome(
      paramsOf({ kind: 'misconfigured', reason: 'unauthorized-trigger', message: 'no trigger "poll"', error }, { queueArn: SCHEDULE_QUEUE_ARN, messageGroupId: 'poll' }, { kind: 'schedule', triggerId: 'poll' }),
      'schedule',
      forwarder,
    );
    expect(forwarder.forwards[1]).toMatchObject({ rejection: 'trigger-not-declared', trigger: 'poll' });
  });

  it('throws for a record of a trigger the task does not declare when the forward fails, so the record returns and the forward is tried again', async () => {
    const failure = new Error('SQS unavailable');
    const forwarder = { forward: async (): Promise<void> => { throw failure; } };
    const error = new WaldeConfigurationError('undeclared');
    await expect(completeQueuedOutcome(paramsOf({ kind: 'misconfigured', reason: 'unauthorized-trigger', message: 'undeclared', error }), 'event', forwarder)).rejects.toBe(failure);
    await expect(completeQueuedOutcome(paramsOf({ kind: 'rejected', reason: 'invalid-input', message: 'x', issues: [] }), 'event', forwarder)).rejects.toBe(failure);
  });

  it('throws the outcome\'s error for any other misconfiguration and for a failure, so Lambda redelivers and backs off', async () => {
    const forwarder = new RecordingDeadLetterForwarder();
    const missingSchema = new WaldeConfigurationError('an input schema is required');
    await expect(completeQueuedOutcome(paramsOf({ kind: 'misconfigured', reason: 'missing-input-schema', message: missingSchema.message, error: missingSchema }), 'event', forwarder)).rejects.toBe(missingSchema);
    const handlerError = new Error('upstream unavailable');
    await expect(completeQueuedOutcome(paramsOf({ kind: 'failed', error: handlerError, message: handlerError.message, durationMs: 3 }), 'event', forwarder)).rejects.toBe(handlerError);
    await expect(completeQueuedOutcome(paramsOf({ kind: 'unauthenticated', message: 'no caller' }), 'event', forwarder)).rejects.toThrow('no caller');
    await expect(completeQueuedOutcome(paramsOf({ kind: 'forbidden', message: 'forbidden' }), 'event', forwarder)).rejects.toThrow('forbidden');
    expect(forwarder.forwards).toEqual([]);
  });

  it('refuses an outcome of a kind it does not know', async () => {
    await expect(completeQueuedOutcome(paramsOf({ kind: 'somethine-else' }), 'event', new RecordingDeadLetterForwarder())).rejects.toThrow(/Unknown task execution outcome kind/);
  });

  it('forwards a probe record before anything else, whatever the outcome and whatever the delivery count, with the nonce as WaldeProbe', async () => {
    const forwarder = new RecordingDeadLetterForwarder();
    for (const outcome of [
      { kind: 'succeeded', output: 1, durationMs: 1 },
      { kind: 'rejected', reason: 'malformed-payload', message: 'probe', issues: [] },
      { kind: 'failed', error: new Error('never ran'), message: 'never ran', durationMs: 0 },
    ]) {
      forwarder.forwards.length = 0;
      await completeQueuedOutcome(paramsOf(outcome, { probe: 'nonce-D' }), 'event', forwarder);
      expect(forwarder.forwards).toHaveLength(1);
      expect(forwarder.forwards[0]).toMatchObject({ rejection: 'probe', probe: 'nonce-D', body: eventEnvelope(), taskName: 'sync-crm', executionId: 'exec-1' });
    }
    forwarder.forwards.length = 0;
    await completeQueuedOutcome(paramsOf({ kind: 'succeeded', output: 1, durationMs: 1 }, { probe: 'nonce-P', receiveCount: 4 }), 'event', forwarder);
    expect(forwarder.forwards[0]).toMatchObject({ rejection: 'probe', probe: 'nonce-P' });
  });
});
