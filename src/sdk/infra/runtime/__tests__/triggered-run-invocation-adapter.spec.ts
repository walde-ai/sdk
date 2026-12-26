import { describe, expect, it } from 'vitest';

import type { TriggerInvocationV1 } from '@/sdk/contracts/triggered-run/v1/trigger-invocation-v1';
import type { ScheduleTriggerSource } from '@/sdk/domain/entities/task-invocation';
import { WaldeSchedule } from '@/sdk/domain/entities/schedule';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { WaldeTrigger } from '@/sdk/domain/entities/task-trigger';
import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';
import { createTaskHandler } from '@/sdk/infra/lambda/walde-task-handler';
import { DefaultInvocationAdapterRegistryFactory } from '../default-invocation-adapter-registry';
import { EventInvocationAdapter } from '../event-invocation-adapter';
import { ScheduleInvocationAdapter } from '../schedule-invocation-adapter';
import { RecordingDeadLetterForwarder } from '../task-testing';
import { TriggeredRunInvocationAdapter } from '../triggered-run-invocation-adapter';
import { EVENT_QUEUE_ARN, SCHEDULE_QUEUE_ARN, SCHEDULE_TRIGGER_ID, eventEnvelope, eventRecord, scheduleRecord, tickEnvelope } from './queued-fixtures';

const forwarder = new RecordingDeadLetterForwarder();
const schedules = new ScheduleInvocationAdapter(forwarder);
const events = new EventInvocationAdapter(forwarder);
const inFuture = () => new Date(Date.now() + 60_000).toISOString();

function invocationOf(kind: 'schedule' | 'event', body: string, overrides?: Partial<TriggerInvocationV1>): TriggerInvocationV1 {
  return {
    waldeInvocation: 'trigger',
    apiVersion: '2026-12-23',
    attemptId: 'run-1.2',
    executionId: 'container-run-1',
    kind,
    delivery: 2,
    // The first receipt of the records in the fixtures.
    firstReceivedAt: new Date(1765874403511).toISOString(),
    deadline: inFuture(),
    message: {
      queueArn: kind === 'schedule' ? SCHEDULE_QUEUE_ARN : EVENT_QUEUE_ARN,
      body,
      messageId: 'msg-1',
      messageGroupId: kind === 'schedule' ? SCHEDULE_TRIGGER_ID : null,
      attributes: {},
    },
    ...overrides,
  };
}

describe('TriggeredRunInvocationAdapter', () => {
  it('decodes a message as the queue adapter of its kind does, with the id of its container run', () => {
    const tick = new TriggeredRunInvocationAdapter(schedules).decode(invocationOf('schedule', tickEnvelope()));
    const inLambda = schedules.decode(scheduleRecord({ body: tickEnvelope(), receiveCount: 2 }));
    expect(tick).toEqual({ ...inLambda, executionId: 'container-run-1', completionMeta: { attemptId: 'run-1.2', deadline: expect.any(Number) } });
    expect(tick).toMatchObject({ ok: true, invocation: { event: { source: { delivery: 2, scheduledTime: '2026-12-16T07:00:00Z' } } } });

    // Without a time in the envelope, the publication is the first receipt.
    for (const body of [eventEnvelope(), eventEnvelope({ time: undefined, id: undefined })]) {
      const event = new TriggeredRunInvocationAdapter(events).decode(invocationOf('event', body));
      const { completionMeta: _meta, ...expected } = events.decode(eventRecord({ body, receiveCount: 2 }));
      expect(event).toMatchObject(expected);
    }
  });

  it('is found by the marker and the kind, and by no queue adapter', () => {
    const registry = new DefaultInvocationAdapterRegistryFactory().create({ deadLetterForwarder: forwarder });
    for (const kind of ['schedule', 'event'] as const) {
      const invocation = invocationOf(kind, '{}');
      expect(registry.find(invocation)).toBeInstanceOf(TriggeredRunInvocationAdapter);
      expect(registry.find(invocation)!.triggerKind).toBe(kind);
    }
    expect(registry.find({ ...invocationOf('event', '{}'), waldeInvocation: 'workflow-step' })?.triggerKind).toBe('workflow-step');
    expect(registry.find(eventRecord())).toBeInstanceOf(EventInvocationAdapter);
  });

  const error = new Error('boom');
  it.each<[string, TaskExecutionOutcome<unknown>, object]>([
    ['a success, without its return value', { kind: 'succeeded', output: { a: 1 }, durationMs: 1 }, { outcome: 'succeeded', error: null }],
    ['an input that the schema refuses', { kind: 'rejected', reason: 'invalid-input', message: 'no id', issues: [] }, { outcome: 'refused', error: { code: 'invalid-input', message: 'no id' } }],
    ['a trigger that this version does not declare', { kind: 'misconfigured', reason: 'unauthorized-trigger', message: 'gone', error }, { outcome: 'refused', error: { code: 'trigger-not-declared', message: 'gone' } }],
    ['a wrong environment', { kind: 'misconfigured', reason: 'invalid-environment', message: 'no key', error }, { outcome: 'failed', error: { code: 'misconfigured', message: 'no key' } }],
    ['a handler that threw', { kind: 'failed', error, message: 'boom', durationMs: 1 }, { outcome: 'failed', error: { code: 'handler-error', message: 'boom' } }],
    ['a handler that refused', { kind: 'forbidden', message: 'Forbidden: no' }, { outcome: 'failed', error: { code: 'handler-error', message: 'Forbidden: no' } }],
  ])('answers %s', (_name, outcome, expected) => {
    expect(complete(outcome, inFuture())).toEqual({ apiVersion: '2026-12-23', attemptId: 'run-1.2', ...expected });
    expect(forwarder.forwards).toEqual([]);
  });

  it('calls a handler that threw after its time limit timed out, and lets one that finished succeed', () => {
    const past = new Date(Date.now() - 1).toISOString();
    expect(complete({ kind: 'failed', error, message: 'aborted', durationMs: 1 }, past)).toMatchObject({ error: { code: 'task-timeout' } });
    expect(complete({ kind: 'succeeded', output: undefined, durationMs: 1 }, past)).toMatchObject({ outcome: 'succeeded' });
  });

  function complete(outcome: TaskExecutionOutcome<unknown>, deadline: string) {
    const adapter = new TriggeredRunInvocationAdapter<ScheduleTriggerSource<unknown>>(schedules);
    const decoded = adapter.decode(invocationOf('schedule', tickEnvelope(), { deadline }));
    if (!decoded.ok) {
      throw new Error('The tick was not decoded');
    }
    return adapter.complete({ outcome, event: decoded.invocation.event, completionMeta: decoded.completionMeta });
  }
});

/** A job as its bundle runs it: the same handler that a Lambda would call. */
describe('a triggered job through its task handler', () => {
  const seen: { readonly executionId: string; readonly eventId: string; readonly delivery: number }[] = [];

  class ExportOrders extends WaldeTask<void, string, ScheduleTriggerSource> {
    readonly inputSchema = WaldeInput.none();
    readonly permissions = [];
    readonly triggers = [WaldeTrigger.schedule(SCHEDULE_TRIGGER_ID, WaldeSchedule.every(1).hours())];

    async handler(): Promise<string> {
      const { execution, event } = this.context;
      seen.push({ executionId: execution.id, eventId: event.id, delivery: event.source.delivery });
      return 'not kept';
    }
  }

  const handler = createTaskHandler(new ExportOrders(), { taskName: 'export-orders', defaultTaskKind: 'task', userPools: [] });
  const tick = tickEnvelope({ data: undefined });

  it('reads the event of the message and the id of the container run, and answers a result', async () => {
    expect(await handler.handle(invocationOf('schedule', tick))).toEqual({ apiVersion: '2026-12-23', attemptId: 'run-1.2', outcome: 'succeeded', error: null });
    expect(seen).toEqual([{ executionId: 'container-run-1', eventId: 'd32c5kddcf5bb8c3', delivery: 2 }]);
  });

  it('refuses a trigger that the version does not declare', async () => {
    const invocation = invocationOf('schedule', tick);
    const answer = await handler.handle({ ...invocation, message: { ...invocation.message, messageGroupId: 'gone' } });
    expect(answer).toMatchObject({ outcome: 'refused', error: { code: 'trigger-not-declared' } });
  });
});
