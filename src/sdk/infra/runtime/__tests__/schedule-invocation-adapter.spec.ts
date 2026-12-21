import { describe, expect, it } from 'vitest';

import { SCHEDULE_TICK_OP } from '@/sdk/domain/entities/walde-cloud-event';
import { RecordingDeadLetterForwarder } from '../task-testing';
import { ScheduleInvocationAdapter } from '../schedule-invocation-adapter';
import { isTriggerQueueArn, unwrapSqsEvent } from '../queued-invocation';
import { EVENT_QUEUE_ARN, SCHEDULE_QUEUE_ARN, STEM, eventEnvelope, eventRecord, scheduleRecord, sqsEvent, tickEnvelope } from './queued-fixtures';

/** The adapter of the schedule trigger (spec issues/2026-12-15-scheduled-event-triggers, part 1). */
describe('ScheduleInvocationAdapter', () => {
  const forwarder = new RecordingDeadLetterForwarder();
  const adapter = new ScheduleInvocationAdapter(forwarder);

  it('is of the schedule kind and handles a record of a schedule queue alone', () => {
    expect(adapter.triggerKind).toBe('schedule');
    expect(adapter.canHandle(scheduleRecord())).toBe(true);
    expect(adapter.canHandle(eventRecord())).toBe(false);
    expect(adapter.canHandle({ httpMethod: 'GET', requestContext: { http: {} } })).toBe(false);
    expect(adapter.canHandle(sqsEvent(scheduleRecord()))).toBe(false);
  });

  it('handles a probe record too, whatever the delivery count: it is forwarded, never run', () => {
    expect(adapter.canHandle(scheduleRecord({ probe: 'nonce', receiveCount: 3 }))).toBe(true);
  });

  it('decodes a tick: the trigger id is the message group, the scheduled instant the envelope\'s time, the input its data, the id the Scheduler execution id', () => {
    const decoded = adapter.decode(scheduleRecord({ body: tickEnvelope(), messageGroupId: 'poll', receiveCount: 2 }));

    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.invocation.event).toEqual({
      id: 'd32c5kddcf5bb8c3',
      occurredAt: '2026-12-16T07:00:00Z',
      source: {
        kind: 'schedule',
        triggerId: 'poll',
        scheduleName: `${STEM}-poll`,
        scheduledTime: '2026-12-16T07:00:00Z',
        delivery: 2,
        input: { region: 'eu' },
      },
    });
    expect(decoded.invocation.input).toBe(decoded.invocation.event.source.input);
    expect(decoded.completionMeta).toMatchObject({ queueArn: SCHEDULE_QUEUE_ARN, messageGroupId: 'poll', receiveCount: 2, probe: '' });
    expect(Object.isFrozen(decoded.invocation.event)).toBe(true);
    expect(Object.isFrozen(decoded.invocation.event.source)).toBe(true);
  });

  it('decodes a tick without data to an undefined input, and names the record when the tick names no id', () => {
    const body = JSON.stringify({ version: '2026-06-22', op: SCHEDULE_TICK_OP, target: 'site:k3v9q2m7xw1p0zr8t4yb', time: '2026-12-16T07:00:00Z' });
    const decoded = adapter.decode(scheduleRecord({ body, messageId: 'msg-9' }));

    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.invocation.input).toBeUndefined();
    expect(decoded.invocation.event.id).toBe('msg-9');
    expect(decoded.invocation.event.source.triggerId).toBe('nightly');
  });

  it('reads the trigger id off the envelope\'s source when the record carries no message group, as a local simulation may not', () => {
    const record = scheduleRecord({ body: tickEnvelope() });
    delete (record.attributes as Record<string, unknown>).MessageGroupId;
    const decoded = adapter.decode(record);

    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.invocation.event.source.triggerId).toBe('nightly');
  });

  it('answers malformed-payload, with the event and the metadata extracted regardless, for a body that is not a tick', () => {
    const decoded = adapter.decode(scheduleRecord({ body: eventEnvelope(), messageGroupId: 'poll' }));

    expect(decoded.ok).toBe(false);
    if (decoded.ok) {
      return;
    }
    expect(decoded.rejection.reason).toBe('malformed-payload');
    expect(decoded.rejection.message).toBe('The envelope\'s op "lead.created" is not a schedule tick.');
    expect(decoded.event.source).toMatchObject({ kind: 'schedule', triggerId: 'poll' });
    expect(decoded.completionMeta).toMatchObject({ queueArn: SCHEDULE_QUEUE_ARN, body: eventEnvelope() });
  });

  it('answers malformed-payload for a probe record before decoding, carrying the nonce in the metadata', () => {
    const decoded = adapter.decode(scheduleRecord({ body: 'not an envelope at all', probe: 'nonce-D', receiveCount: 2 }));

    expect(decoded.ok).toBe(false);
    if (decoded.ok) {
      return;
    }
    expect(decoded.rejection.message).toBe('The record is the readiness probe of the event triggers and is never an invocation.');
    expect(decoded.completionMeta.probe).toBe('nonce-D');
  });

  it('completes a success with nothing and a rejection with a forward to the dead-letter queue, the trigger named by its group', async () => {
    const decoded = adapter.decode(scheduleRecord({ body: tickEnvelope() }));
    if (!decoded.ok) {
      throw new Error('expected a decoded tick');
    }
    const execution = { id: decoded.invocation.event.id, taskName: 'daily-lead-digest', taskKind: 'task' as const };
    const event = decoded.invocation.event;

    await expect(adapter.complete({ outcome: { kind: 'succeeded', output: undefined, durationMs: 1 }, event, completionMeta: decoded.completionMeta, execution })).resolves.toBeUndefined();
    expect(forwarder.forwards).toEqual([]);

    await expect(adapter.complete({ outcome: { kind: 'rejected', reason: 'invalid-input', message: 'Invalid input: region', issues: [] }, event, completionMeta: decoded.completionMeta, execution })).resolves.toBeUndefined();
    expect(forwarder.forwards).toEqual([expect.objectContaining({ rejection: 'invalid-input', trigger: 'nightly', messageGroupId: 'nightly', taskName: 'daily-lead-digest', queueArn: SCHEDULE_QUEUE_ARN })]);
  });

  it('throws the outcome\'s error for a failure, so the tick returns after the visibility timeout', async () => {
    const decoded = adapter.decode(scheduleRecord({ body: tickEnvelope() }));
    if (!decoded.ok) {
      throw new Error('expected a decoded tick');
    }
    const error = new Error('upstream unavailable');

    await expect(adapter.complete({ outcome: { kind: 'failed', error, message: error.message, durationMs: 1 }, event: decoded.invocation.event, completionMeta: decoded.completionMeta })).rejects.toBe(error);
  });

  it('works on the record of the SQS event a Lambda delivers, once unwrapped, and refuses a batch', () => {
    const record = unwrapSqsEvent(sqsEvent(scheduleRecord({ body: tickEnvelope() })));

    expect(isTriggerQueueArn(record.eventSourceARN)?.kind).toBe('schedule');
    expect(adapter.decode(record).ok).toBe(true);
    expect(() => unwrapSqsEvent(sqsEvent(scheduleRecord(), scheduleRecord()))).toThrow(/batch size of 1/);
  });
});
