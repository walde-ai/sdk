import { describe, expect, it } from 'vitest';

import { RecordingDeadLetterForwarder } from '../task-testing';
import { EventInvocationAdapter } from '../event-invocation-adapter';
import { EVENT_QUEUE_ARN, eventEnvelope, eventRecord } from './queued-fixtures';

/** The adapter of the event trigger (spec issues/2026-12-15-scheduled-event-triggers, part 1). */
describe('EventInvocationAdapter', () => {
  const forwarder = new RecordingDeadLetterForwarder();
  const adapter = new EventInvocationAdapter(forwarder);

  it('is of the event kind and handles a record of an event queue alone', () => {
    expect(adapter.triggerKind).toBe('event');
    expect(adapter.canHandle(eventRecord())).toBe(true);
    expect(adapter.canHandle({ Records: [eventRecord()] })).toBe(false);
    expect(adapter.canHandle({ body: '{}' })).toBe(false);
  });

  it('decodes an application event: the name is the op, the id the publisher\'s event id, the input the data; the trigger id is the runtime\'s to resolve', () => {
    const decoded = adapter.decode(eventRecord({ body: eventEnvelope(), receiveCount: 1 }));

    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.invocation.event).toEqual({
      id: '94d1b0f2-1c1e-4a3a-9d0b-2f3f6c7c8e9a',
      occurredAt: '2026-12-16T09:14:02.511Z',
      source: {
        kind: 'event',
        triggerId: '',
        name: 'lead.created',
        eventId: '94d1b0f2-1c1e-4a3a-9d0b-2f3f6c7c8e9a',
        publishedAt: '2026-12-16T09:14:02.511Z',
        publisher: 'submit-lead',
        delivery: 1,
        input: { leadId: 'l-1' },
      },
    });
    expect(decoded.invocation.input).toEqual({ leadId: 'l-1' });
    expect(decoded.completionMeta).toMatchObject({ queueArn: EVENT_QUEUE_ARN, receiveCount: 1, messageGroupId: '' });
  });

  it('falls back to the record\'s id and first delivery, and to an external publisher, when the envelope names none', () => {
    const body = JSON.stringify({ version: '2026-06-22', op: 'lead.created', target: 'site:k3v9q2m7xw1p0zr8t4yb', data: { leadId: 'l-2' } });
    const decoded = adapter.decode(eventRecord({ body, messageId: 'msg-7' }));

    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.invocation.event.id).toBe('msg-7');
    expect(decoded.invocation.event.occurredAt).toBe(new Date(1765874403511).toISOString());
    expect(decoded.invocation.event.source).toMatchObject({ eventId: 'msg-7', publishedAt: new Date(1765874403511).toISOString(), publisher: 'external' });
  });

  it('decodes an event without data to an undefined input', () => {
    const body = JSON.stringify({ version: '2026-06-22', op: 'lead.created', target: 'site:s', id: 'e-1', time: '2026-12-16T09:14:02.511Z' });
    const decoded = adapter.decode(eventRecord({ body }));

    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.invocation.input).toBeUndefined();
  });

  it('answers malformed-payload for an op outside the application namespace, still naming the event so the dead letter says which it was', () => {
    const decoded = adapter.decode(eventRecord({ body: eventEnvelope({ op: 'walde.schedule.tick' }) }));

    expect(decoded.ok).toBe(false);
    if (decoded.ok) {
      return;
    }
    expect(decoded.rejection).toEqual({
      reason: 'malformed-payload',
      message: 'The envelope\'s op "walde.schedule.tick" belongs to the platform\'s reserved "walde." namespace and is not an application event.',
    });
    expect(decoded.event.source).toMatchObject({ kind: 'event', name: 'walde.schedule.tick' });
  });

  it('answers malformed-payload for a body that is not the envelope, naming no event', () => {
    const decoded = adapter.decode(eventRecord({ body: '{"hello":1}' }));

    expect(decoded.ok).toBe(false);
    if (decoded.ok) {
      return;
    }
    expect(decoded.rejection.message).toBe('The record is not an event envelope of version 2026-06-22.');
    expect(decoded.event.source).toMatchObject({ kind: 'event', name: '', eventId: 'msg-1' });
    expect(adapter.decode(eventRecord({ body: 'garbage' })).ok).toBe(false);
  });

  it('answers malformed-payload for a probe record before decoding, carrying the nonce in the metadata', () => {
    const decoded = adapter.decode(eventRecord({ body: 'anything', probe: 'nonce-P', receiveCount: 5 }));

    expect(decoded.ok).toBe(false);
    if (decoded.ok) {
      return;
    }
    expect(decoded.completionMeta.probe).toBe('nonce-P');
    expect(decoded.rejection.message).toBe('The record is the readiness probe of the event triggers and is never an invocation.');
  });

  it('completes a success with nothing, a rejection with a forward naming event:<name>, and a failure with a throw', async () => {
    const decoded = adapter.decode(eventRecord({ body: eventEnvelope() }));
    if (!decoded.ok) {
      throw new Error('expected a decoded event');
    }
    const event = decoded.invocation.event;
    const completionMeta = decoded.completionMeta;
    const execution = { id: event.id, taskName: 'sync-crm', taskKind: 'task' as const };

    await expect(adapter.complete({ outcome: { kind: 'succeeded', output: undefined, durationMs: 1 }, event, completionMeta, execution })).resolves.toBeUndefined();
    expect(forwarder.forwards).toEqual([]);

    await adapter.complete({ outcome: { kind: 'rejected', reason: 'invalid-input', message: 'Invalid input: leadId', issues: [] }, event, completionMeta, execution });
    expect(forwarder.forwards).toEqual([expect.objectContaining({ rejection: 'invalid-input', trigger: 'event:lead.created', taskName: 'sync-crm', executionId: event.id })]);
    expect('messageGroupId' in forwarder.forwards[0]).toBe(false);

    const error = new Error('crm down');
    await expect(adapter.complete({ outcome: { kind: 'failed', error, message: error.message, durationMs: 2 }, event, completionMeta, execution })).rejects.toBe(error);
  });
});
