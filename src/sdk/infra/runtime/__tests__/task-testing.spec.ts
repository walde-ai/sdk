import { createHmac, timingSafeEqual } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { EVENT_QUEUE_ARN, eventEnvelope, eventRecord, scheduleRecord, tickEnvelope } from './queued-fixtures';
import { createQueuedInvocationAdapters, handleTask, invokeTask, simulateEvent, simulateRawRequest, simulateSchedule, simulateWorkflowStep } from '../task-testing';
import { RecordingDeadLetterForwarder, createTaskContext } from '../task-testing';
import type { EventTriggerSource, ScheduleTriggerSource, WorkflowStepTriggerSource } from '@/sdk/domain/entities/task-invocation';
import { WaldeApi } from '@/sdk/domain/entities/api';
import type { WaldeRawRequest } from '@/sdk/domain/entities/raw-request';
import { WaldeForbiddenError } from '@/sdk/domain/errors';
import { WaldeTrigger } from '@/sdk/domain/entities/task-trigger';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { TRIGGER_BRAND, TRIGGER_PAYLOAD } from '@/sdk/domain/entities/task-trigger';
import { WaldeEvent } from '@/sdk/domain/entities/walde-event';

/** The helpers a test uses to run a queued trigger (spec issues/2026-12-15-scheduled-event-triggers, part 1). */
describe('the queued-trigger testing helpers', () => {
  class OnNightly extends WaldeTask<undefined, string, ScheduleTriggerSource> {
    readonly inputSchema = WaldeInput.none();
    readonly triggers = [{ [TRIGGER_BRAND]: true as const, kind: 'schedule' as const, id: 'nightly', [TRIGGER_PAYLOAD]: undefined }];

    async handler(): Promise<string> {
      return `ran ${this.context.event.source.triggerId}`;
    }
  }

  const source: ScheduleTriggerSource = { kind: 'schedule', triggerId: 'nightly', scheduleName: 'n', scheduledTime: '2026-12-16T07:00:00Z', delivery: 1, input: undefined };

  it('createQueuedInvocationAdapters answers a registry of the schedule and event adapters over the forwarder, in that order', () => {
    const forwarder = new RecordingDeadLetterForwarder();
    const adapters = createQueuedInvocationAdapters(forwarder);

    expect(adapters.all().map((adapter) => adapter.triggerKind)).toEqual(['schedule', 'event']);
    expect(adapters.schedule.triggerKind).toBe('schedule');
    expect(adapters.event.triggerKind).toBe('event');
    expect(adapters.find(scheduleRecord())).toBe(adapters.schedule);
    expect(adapters.find(eventRecord())).toBe(adapters.event);
  });

  it('RecordingDeadLetterForwarder records what the runtime asked to forward, frozen, and forwards nothing', () => {
    const forwarder = new RecordingDeadLetterForwarder();

    return forwarder.forward({ body: 'b', queueArn: EVENT_QUEUE_ARN, region: 'eu-central-1', queueName: 'q', rejection: 'probe', message: 'm', taskName: 't', trigger: 'p', executionId: 'e', firstReceivedAt: 'f', probe: 'n' })
      .then(() => {
        expect(forwarder.forwards).toEqual([expect.objectContaining({ rejection: 'probe', probe: 'n' })]);
        expect(Object.isFrozen(forwarder.forwards[0])).toBe(true);
      });
  });

  it('invokeTask answers the outcome of a tick, and handleTask runs the completion too, as the Lambda does', async () => {
    const forwarder = new RecordingDeadLetterForwarder();
    const adapters = createQueuedInvocationAdapters(forwarder);
    const context = createTaskContext({ taskName: 'digest', taskKind: 'task', source });
    const rawEvent = scheduleRecord({ body: tickEnvelope({ data: undefined }) });

    const outcome = await invokeTask(new OnNightly(), { context, input: undefined, adapters, rawEvent });
    expect(outcome).toEqual({ kind: 'succeeded', output: 'ran nightly', durationMs: expect.any(Number) });

    await expect(handleTask(new OnNightly(), { context, input: undefined, adapters, rawEvent: eventRecord({ body: 'not an envelope' }) })).resolves.toBeUndefined();
    expect(forwarder.forwards).toEqual([expect.objectContaining({ rejection: 'malformed-payload', taskName: 'digest' })]);
    expect(context.logger.messages()).toContain('Task invocation forwarded');
  });
});

/** `this.context.site` in a test (spec issues/2026-12-23-stripe-connector, spec 02). */
describe('the address of the stage in a test', () => {
  class LinkBack extends WaldeTask<undefined, string, ScheduleTriggerSource> {
    readonly inputSchema = WaldeInput.none();
    readonly triggers = [{ [TRIGGER_BRAND]: true as const, kind: 'schedule' as const, id: 'nightly', [TRIGGER_PAYLOAD]: undefined }];

    async handler(): Promise<string> {
      return `${this.context.site.url}/thank-you`;
    }
  }

  const source: ScheduleTriggerSource = { kind: 'schedule', triggerId: 'nightly', scheduleName: 'n', scheduledTime: '2026-12-16T07:00:00Z', delivery: 1, input: undefined };

  async function linkWith(siteUrl: string | undefined): Promise<unknown> {
    const context = createTaskContext({ taskName: 'link-back', taskKind: 'task', source, siteUrl });
    const adapters = createQueuedInvocationAdapters(new RecordingDeadLetterForwarder());
    return await invokeTask(new LinkBack(), { context, input: undefined, adapters, rawEvent: scheduleRecord({ body: tickEnvelope({ data: undefined }) }) });
  }

  it('is the one that the test names', async () => {
    expect(await linkWith('https://shop.example')).toMatchObject({ kind: 'succeeded', output: 'https://shop.example/thank-you' });
  });

  it('is an address that leads nowhere when the test names none', async () => {
    expect(await linkWith(undefined)).toMatchObject({ kind: 'succeeded', output: 'https://test-site.example/thank-you' });
  });
});

/** `simulateSchedule` (spec issues/2026-12-15-scheduled-event-triggers, part 2): the parameters of one tick. */
describe('simulateSchedule', () => {
  class DailyLeadDigest extends WaldeTask<undefined, string, ScheduleTriggerSource> {
    readonly inputSchema = WaldeInput.none();
    readonly triggers = [{ [TRIGGER_BRAND]: true as const, kind: 'schedule' as const, id: 'nightly', [TRIGGER_PAYLOAD]: undefined }];

    async handler(): Promise<string> {
      const source = this.context.event.source;
      this.context.logger.info('digest started', { triggerId: source.triggerId, for: source.scheduledTime });
      return 'done';
    }
  }

  it('builds the context of a first delivery of the trigger\'s tick, with the scheduled instant on the source and on the event', async () => {
    const outcome = await invokeTask(new DailyLeadDigest(), {
      ...simulateSchedule({ triggerId: 'nightly', scheduledTime: '2026-12-16T07:00:00Z' }),
      input: undefined,
    });

    expect(outcome.kind).toBe('succeeded');
    const { context } = simulateSchedule({ triggerId: 'nightly', scheduledTime: '2026-12-16T07:00:00Z' });
    expect(context.event.source).toEqual({
      kind: 'schedule',
      triggerId: 'nightly',
      scheduleName: 'simulated-nightly',
      scheduledTime: '2026-12-16T07:00:00Z',
      delivery: 1,
      input: undefined,
    });
    expect(context.event.id).toBe('test-schedule-nightly');
    expect(context.event.occurredAt).toBe('2026-12-16T07:00:00Z');
    expect(context.execution).toMatchObject({ taskName: 'task', taskKind: 'task', id: 'test-schedule-nightly' });
  });

  it('carries the static input on the source, which the handler reads narrowed with it, and names the task when asked', async () => {
    interface PollInput {
      region: 'eu';
      maxBatch: string;
    }
    class RegionSync extends WaldeTask<PollInput, string, ScheduleTriggerSource<PollInput>> {
      readonly inputSchema = { safeParse: (raw: unknown) => ({ success: true as const, data: raw as PollInput }) };
      readonly triggers = [{ [TRIGGER_BRAND]: true as const, kind: 'schedule' as const, id: 'poll', [TRIGGER_PAYLOAD]: undefined as unknown as PollInput }];

      async handler(input: PollInput): Promise<string> {
        return `${this.context.event.source.input.region}:${input.maxBatch}`;
      }
    }

    const outcome = await invokeTask(new RegionSync(), {
      ...simulateSchedule<PollInput>({ triggerId: 'poll', input: { region: 'eu', maxBatch: '100' }, taskName: 'region-sync' }),
      input: { region: 'eu', maxBatch: '100' },
    });

    expect(outcome).toEqual({ kind: 'succeeded', output: 'eu:100', durationMs: expect.any(Number) });
    expect(simulateSchedule({ triggerId: 'poll', taskName: 'region-sync' }).context.execution.taskName).toBe('region-sync');
  });

  it('uses the moment of the call when no instant is given', () => {
    const before = Date.now();
    const { context } = simulateSchedule({ triggerId: 'nightly' });

    expect(Date.parse(context.event.source.scheduledTime)).toBeGreaterThanOrEqual(before);
  });
});

/** `simulateEvent` (spec issues/2026-12-15-scheduled-event-triggers, part 3): the parameters of one delivery of an application event. */
describe('simulateEvent', () => {
  const LeadCreatedPayloadSchema = { safeParse: (raw: unknown) => (typeof (raw as { leadId?: unknown })?.leadId === 'string' ? { success: true as const, data: raw as { leadId: string } } : { success: false as const, error: { issues: [{ path: ['leadId'], message: 'Expected string' }] } }) };
  const LeadCreated = WaldeEvent.define({ name: 'lead.created', payload: LeadCreatedPayloadSchema });
  type LeadCreatedPayload = { leadId: string };

  class SyncCrm extends WaldeTask<LeadCreatedPayload, string, EventTriggerSource<LeadCreatedPayload>> {
    readonly inputSchema = LeadCreatedPayloadSchema;
    readonly triggers = [WaldeTrigger.event('on-lead', LeadCreated)];

    async handler(input: LeadCreatedPayload): Promise<string> {
      const source = this.context.event.source;
      return `${source.triggerId}:${source.name}:${source.input.leadId}:${input.leadId}:${source.publisher}:${source.delivery}`;
    }
  }

  it('builds the context of one publication, and the task runs from the payload alone, as the Surfaces write it', async () => {
    const delivered = await invokeTask(new SyncCrm(), {
      ...simulateEvent({ name: 'lead.created', data: { leadId: 'l-1' }, publisher: 'submit-lead' }),
      input: undefined,
    });

    expect(delivered).toEqual({ kind: 'succeeded', output: 'on-lead:lead.created:l-1:l-1:submit-lead:1', durationMs: expect.any(Number) });
  });

  it('names no trigger: the runtime resolves the trigger id by the event name against the task\'s triggers', async () => {
    const { context } = simulateEvent({ name: 'lead.created', data: { leadId: 'l-1' } });

    expect(context.event.source).toEqual({
      kind: 'event',
      triggerId: '',
      name: 'lead.created',
      eventId: 'test-event',
      publishedAt: expect.any(String),
      publisher: 'test',
      delivery: 1,
      input: { leadId: 'l-1' },
    });
    expect(context.event.id).toBe('test-event');
    expect(context.event.occurredAt).toBe(context.event.source.publishedAt);
    expect(context.execution).toMatchObject({ taskName: 'task', taskKind: 'task', id: 'test-event' });
  });

  it('carries the id, the instant and the task name it is given', () => {
    const { context } = simulateEvent({ name: 'lead.created', data: { leadId: 'l-1' }, eventId: 'e-7', publisher: 'p', publishedAt: '2026-12-16T09:14:02.511Z', taskName: 'sync-crm' });

    expect(context.event.id).toBe('e-7');
    expect(context.event.occurredAt).toBe('2026-12-16T09:14:02.511Z');
    expect(context.execution.taskName).toBe('sync-crm');
    expect(context.event.source.publisher).toBe('p');
  });

  it('still lets a test deliver an input of its own in place of the payload, which the schema then judges', async () => {
    const replaced = await invokeTask(new SyncCrm(), { ...simulateEvent({ name: 'lead.created', data: { leadId: 'l-1' } }), input: { leadId: 'l-9' } });
    expect(replaced).toMatchObject({ kind: 'succeeded', output: 'on-lead:lead.created:l-9:l-9:test:1' });

    const refused = await invokeTask(new SyncCrm(), { ...simulateEvent({ name: 'lead.created', data: { leadId: 'l-1' } }), input: { leadId: 7 } });
    expect(refused).toMatchObject({ kind: 'rejected', reason: 'invalid-input' });
  });
});

/** `simulateRawRequest` (#2078), with the documented check of a Stripe signature. */
describe('simulateRawRequest', () => {
  const SECRET = 'signing-secret-of-the-test';
  const TOLERANCE_SECONDS = 300;

  function verifyStripeSignature(request: WaldeRawRequest, secret: string, nowSeconds: number): void {
    const header = request.header('stripe-signature');
    const entries = (header.isSome() ? header.value : '').split(',').map((entry) => entry.trim().split('='));
    const timestamp = entries.filter(([key]) => key === 't').map(([, value = '']) => value)[0] ?? '';
    const signatures = entries
      .filter(([key, value = '']) => key === 'v1' && /^[0-9a-f]{64}$/.test(value))
      .map(([, value = '']) => Buffer.from(value, 'hex'));
    const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(request.body).digest();
    const authentic = signatures.some((signature) => timingSafeEqual(signature, expected));
    const recent = Math.abs(nowSeconds - Number(timestamp)) <= TOLERANCE_SECONDS;
    if (!authentic || !recent) {
      throw new WaldeForbiddenError('the signature is not valid.');
    }
  }

  class StripeWebhook extends WaldeApi<WaldeRawRequest, string> {
    readonly inputSchema = WaldeInput.rawRequest();

    async handler(request: WaldeRawRequest): Promise<string> {
      verifyStripeSignature(request, SECRET, Date.now() / 1000);
      return (JSON.parse(request.text()) as { id: string }).id;
    }
  }

  const body = '{ "id": "evt_1",  "name": "Zoë" }\n';
  const sign = (secret: string, ageSeconds = 0): string => {
    const timestamp = Math.floor(Date.now() / 1000) - ageSeconds;
    return `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
  };
  const deliver = (headers: Record<string, string>) => invokeTask(new StripeWebhook(), simulateRawRequest({ method: 'POST', body, headers }));

  it('delivers a valid event', async () => {
    expect(await deliver({ 'Stripe-Signature': sign(SECRET) })).toMatchObject({ kind: 'succeeded', output: 'evt_1' });
  });

  it('delivers a forged, an old and an unsigned event, which the handler refuses', async () => {
    for (const headers of [{ 'Stripe-Signature': sign('another-secret') }, { 'Stripe-Signature': sign(SECRET, 301) }, {}]) {
      expect(await deliver(headers)).toMatchObject({ kind: 'forbidden' });
    }
  });

  it('fills what the test leaves out, and takes bytes', () => {
    const { input, context } = simulateRawRequest({ method: 'GET', body: new Uint8Array([255]), query: 'a=1', taskName: 'hook' });
    const request = input as WaldeRawRequest;
    expect([request.method, request.path, request.query, [...request.body], request.headers]).toEqual(['GET', '/_walde/api/hook', 'a=1', [255], {}]);
    expect(context.execution).toMatchObject({ taskName: 'hook', taskKind: 'api' });
    expect(context.event.source).toMatchObject({ kind: 'http-api', method: 'GET', path: '/_walde/api/hook' });
  });

  it('arrives at the path the API declares, under its own name (#2045)', () => {
    const { input, context } = simulateRawRequest({ method: 'POST', body, taskName: 'stripe-webhook', path: 'webhooks/stripe' });
    expect((input as WaldeRawRequest).path).toBe('/_walde/api/webhooks/stripe');
    expect(context.execution).toMatchObject({ taskName: 'stripe-webhook' });
    expect(context.event.source).toMatchObject({ path: '/_walde/api/webhooks/stripe' });
  });
});

describe('simulateWorkflowStep (#2053)', () => {
  class NotifyKitchen extends WaldeTask<{ item: string }, { notified: boolean; attempt: number }, WorkflowStepTriggerSource> {
    readonly inputSchema = z.object({ item: z.string() });
    readonly outputSchema = z.object({ notified: z.boolean(), attempt: z.number().max(3) });

    async handler(): Promise<{ notified: boolean; attempt: number }> {
      return { notified: !this.context.signal.aborted, attempt: this.context.event.source.attempt };
    }
  }

  it('runs a task without a trigger as a step, and checks its output', async () => {
    const run = (overrides: object) => invokeTask(new NotifyKitchen(), simulateWorkflowStep({ input: { item: 'pizza' }, step: 'notifyKitchen', ...overrides }));

    expect(await run({})).toMatchObject({ kind: 'succeeded', output: { notified: true, attempt: 1 } });
    expect(await run({ attempt: 4 })).toMatchObject({ kind: 'failed', reason: 'invalid-output' });
    expect(await run({ input: {} })).toMatchObject({ kind: 'rejected', reason: 'invalid-input' });
    expect(await run({ deadline: '2026-01-01T00:00:00.000Z' })).toMatchObject({ kind: 'rejected', reason: 'not-started' });
  });

  describe('with a timeout', () => {
    class Slow extends WaldeTask<{ obeys: boolean }, { done: boolean }, WorkflowStepTriggerSource> {
      readonly inputSchema = z.object({ obeys: z.boolean() });
      readonly outputSchema = z.object({ done: z.boolean() });

      /** Ends when its signal fires, or never. */
      async handler({ obeys }: { obeys: boolean }): Promise<{ done: boolean }> {
        const { signal } = this.context;
        return await new Promise((_resolve, reject) => {
          if (obeys) {
            signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
          }
        });
      }
    }

    beforeEach(() => {
      vi.useFakeTimers({ now: Date.parse('2026-12-24T10:00:00.000Z') });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it.each([
      [true, 1_000, 'The run reached its time limit'],
      [false, 3_000, 'The step did not finish within its timeout of 1 seconds.'],
    ])('shows how a handler reacts that obeys its signal: %s', async (obeys, endsAfterMs, message) => {
      const ended = vi.fn();
      void invokeTask(new Slow(), simulateWorkflowStep({ input: { obeys }, step: 'slow', timeout: '1s' })).then(ended);
      await vi.advanceTimersByTimeAsync(endsAfterMs - 1);
      expect(ended).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(ended).toHaveBeenCalledWith(expect.objectContaining({ kind: 'failed', message }));
    });

    it('names the earlier of the timeout and the deadline', () => {
      const deadlineOf = (overrides: object): string => simulateWorkflowStep({ input: {}, step: 'slow', timeout: '1m', ...overrides }).context.event.source.deadline;
      expect(deadlineOf({})).toBe('2026-12-24T10:01:00.000Z');
      expect(deadlineOf({ deadline: '2026-12-24T10:00:30.000Z' })).toBe('2026-12-24T10:00:30.000Z');
    });

    it.each(['0s', '1.5s', 'soon'])('refuses the timeout %s', (timeout) => {
      expect(() => simulateWorkflowStep({ input: {}, step: 'slow', timeout: timeout as '1s' })).toThrow(`The timeout "${timeout}" is not a duration`);
    });
  });

  it('fills what the test leaves out, and keeps the event id across attempts', () => {
    const { context, input } = simulateWorkflowStep({ input: { item: 'pizza' }, step: 'notifyKitchen' });
    expect(input).toEqual({ item: 'pizza' });
    expect(context.event.source).toEqual({
      kind: 'workflow-step', executionId: 'test-run', workflow: 'test-workflow', version: '1', step: 'notifyKitchen', iteration: 0, attempt: 1,
      deadline: expect.any(String), caseId: 'test-case', caseReference: 1,
    });
    expect(Math.round((Date.parse(context.event.source.deadline) - Date.now()) / 60_000)).toBe(15);

    const idOf = (overrides: object): string => simulateWorkflowStep({ input: {}, step: 'notifyKitchen', ...overrides }).context.event.id;
    expect(idOf({ attempt: 2 })).toBe(context.event.id);
    expect(idOf({ iteration: 1 })).not.toBe(context.event.id);
  });
});
