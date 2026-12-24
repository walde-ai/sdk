import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WaldeTask } from '@/sdk/domain/entities/task';
import type { EventTriggerSource } from '@/sdk/domain/entities/task-invocation';
import { WaldeEvent } from '@/sdk/domain/entities/walde-event';
import { EVENT_ENVELOPE_VERSION } from '@/sdk/domain/entities/walde-cloud-event';
import { WaldeTrigger } from '@/sdk/domain/entities/task-trigger';
import { LOCAL_SITE_ID } from '@/sdk/infra/dev/local-notification-relay';
import { LocalEventDispatcher } from '../local-event-dispatcher';
import type { LocalEventSubscriber } from '../local-event-dispatcher';

/**
 * The local event dispatcher of `walde dev` (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 3): it routes an
 * envelope by its name to the tasks that subscribe to it, in task name
 * order, through a record of each task's own event queue and the production
 * runtime, and answers the outcome of every delivery.
 */
describe('LocalEventDispatcher', () => {
  let root: string;
  let deadLetterRoot: string;
  let ran: string;
  const lines: string[] = [];
  const log = (line: string): void => {
    lines.push(line);
  };

  /** Appends what the handler read of its context to `<root>/ran/<name>.log`. */
  function record(name: string, seen: unknown): void {
    fs.mkdirSync(ran, { recursive: true });
    fs.appendFileSync(path.join(ran, `${name}.log`), `${JSON.stringify(seen)}\n`);
  }

  const leadSchema = {
    safeParse: (raw: unknown) => {
      const leadId = (raw as { leadId?: unknown } | null)?.leadId;
      return typeof leadId === 'string' && leadId.length > 0
        ? { success: true as const, data: { leadId } }
        : { success: false as const, error: { issues: [{ path: ['leadId'], message: 'Invalid input: expected string, received number' }] } };
    },
  };
  const LeadCreated = WaldeEvent.define({ name: 'lead.created', payload: leadSchema });
  const OrderPaid = WaldeEvent.define({ name: 'order.paid', payload: leadSchema });

  class SyncCrm extends WaldeTask<{ leadId: string }, void, EventTriggerSource<{ leadId: string }>> {
    readonly inputSchema = leadSchema;
    readonly triggers = [WaldeTrigger.event('on-lead', LeadCreated), WaldeTrigger.event('on-order', OrderPaid)];

    async handler(input: { leadId: string }): Promise<void> {
      const source = this.context.event.source;
      record('sync-crm', {
        input,
        triggerId: source.triggerId,
        name: source.name,
        eventId: source.eventId,
        publishedAt: source.publishedAt,
        publisher: source.publisher,
        delivery: source.delivery,
        id: this.context.event.id,
        task: this.context.execution.taskName,
      });
    }
  }

  class CrmArchive extends WaldeTask<{ leadId: string }, void, EventTriggerSource<{ leadId: string }>> {
    readonly inputSchema = leadSchema;
    readonly triggers = [WaldeTrigger.event('lead', LeadCreated)];

    async handler(): Promise<void> {
      record('crm-archive', { ran: true });
    }
  }

  class StrictSync extends WaldeTask<{ leadId: string }, void, EventTriggerSource<{ leadId: string }>> {
    readonly inputSchema = leadSchema;
    readonly triggers = [WaldeTrigger.event('strict', OrderPaid)];

    async handler(input: { leadId: string }): Promise<void> {
      record('strict-sync', { input });
    }
  }

  class ThrowingSync extends WaldeTask<{ leadId: string }, void, EventTriggerSource<{ leadId: string }>> {
    readonly inputSchema = leadSchema;
    readonly triggers = [WaldeTrigger.event('boom', OrderPaid)];

    async handler(): Promise<void> {
      throw new Error('crm unreachable');
    }
  }

  class UnbuildableSync extends WaldeTask<{ leadId: string }, void, EventTriggerSource<{ leadId: string }>> {
    readonly inputSchema = leadSchema;
    readonly triggers = [WaldeTrigger.event('late', OrderPaid)];

    constructor() {
      super();
      throw new Error('a store is missing');
    }

    async handler(): Promise<void> {}
  }

  let subscribers: LocalEventSubscriber[];

  beforeEach(() => {
    lines.length = 0;
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-local-event-dispatcher-'));
    deadLetterRoot = path.join(root, '.walde/dead-letters');
    ran = path.join(root, 'ran');
    subscribers = [
      { taskName: 'sync-crm', taskConstructor: SyncCrm, timeoutSeconds: 30, eventTriggers: [{ id: 'on-lead', name: 'lead.created' }, { id: 'on-order', name: 'order.paid' }] },
      { taskName: 'crm-archive', taskConstructor: CrmArchive, timeoutSeconds: 30, eventTriggers: [{ id: 'lead', name: 'lead.created' }] },
    ];
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function dispatcher(now?: () => Date): LocalEventDispatcher {
    return new LocalEventDispatcher({
      subscribers: (): readonly LocalEventSubscriber[] => subscribers,
      userPools: (): [] => [],
      deadLetterRoot,
      log,
      ...(now !== undefined ? { now } : {}),
    });
  }

  function envelopeOf(name: string, source = 'cli', data: unknown = { leadId: 'l-1' }): Parameters<LocalEventDispatcher['dispatch']>[0]['envelope'] {
    return { version: EVENT_ENVELOPE_VERSION, op: name, target: `site:${LOCAL_SITE_ID}`, id: '94d1b0f2-1c1e-4a3a-9d0b-2f3f6c7c8e9a', time: '2026-12-16T09:14:02.511Z', source, data: data as Record<string, unknown> };
  }

  it('routes an envelope by its name, to every task that subscribes to it, in task name order, and logs the two lines', async () => {
    const deliveries = await dispatcher().dispatch({ envelope: envelopeOf('lead.created') });

    expect(deliveries.map((delivery) => [delivery.task, delivery.triggerId, delivery.outcome.kind])).toEqual([
      ['crm-archive', 'lead', 'succeeded'],
      ['sync-crm', 'on-lead', 'succeeded'],
    ]);
    expect(lines).toEqual([
      '[event] lead.created 94d1b0f2-1c1e-4a3a-9d0b-2f3f6c7c8e9a published by cli',
      expect.stringMatching(/^\[event\] lead\.created -> crm-archive\/lead succeeded \(\d+ ms\)$/),
      expect.stringMatching(/^\[event\] lead\.created -> sync-crm\/on-lead succeeded \(\d+ ms\)$/),
    ]);
    for (const delivery of deliveries) {
      expect(Object.isFrozen(delivery)).toBe(true);
      expect(delivery.deadLetter).toBeUndefined();
    }
  });

  it('delivers through a record of each task\'s own event queue, so the handler reads what a deployed delivery carries', async () => {
    await dispatcher(() => new Date('2026-12-16T09:14:03.000Z')).dispatch({ envelope: envelopeOf('lead.created', 'submit-lead') });

    const seen = JSON.parse(fs.readFileSync(path.join(ran, 'sync-crm.log'), 'utf8'));
    expect(seen).toEqual({
      input: { leadId: 'l-1' },
      triggerId: 'on-lead',
      name: 'lead.created',
      eventId: '94d1b0f2-1c1e-4a3a-9d0b-2f3f6c7c8e9a',
      publishedAt: '2026-12-16T09:14:02.511Z',
      publisher: 'submit-lead',
      delivery: 1,
      id: '94d1b0f2-1c1e-4a3a-9d0b-2f3f6c7c8e9a',
      task: 'sync-crm',
    });
    expect(lines[0]).toBe('[event] lead.created 94d1b0f2-1c1e-4a3a-9d0b-2f3f6c7c8e9a published by submit-lead');
  });

  it('names the task\'s trigger by the event\'s name, whichever of its triggers declares it', async () => {
    const deliveries = await dispatcher().dispatch({ envelope: envelopeOf('order.paid') });

    expect(deliveries.map((delivery) => [delivery.task, delivery.triggerId])).toEqual([['sync-crm', 'on-order']]);
    expect(lines[0]).toContain('order.paid 94d1b0f2-1c1e-4a3a-9d0b-2f3f6c7c8e9a published by cli');
  });

  it('answers an empty list, and says so, for a name nothing subscribes to', async () => {
    const deliveries = await dispatcher().dispatch({ envelope: envelopeOf('lead.created.v2') });

    expect(deliveries).toEqual([]);
    expect(lines).toEqual([
      '[event] lead.created.v2 94d1b0f2-1c1e-4a3a-9d0b-2f3f6c7c8e9a published by cli',
      '[event] lead.created.v2 -> no task of this workspace subscribes to it',
    ]);
  });

  it('reads the tasks at each dispatch, so a task loaded later is delivered to', async () => {
    subscribers = [];
    expect(await dispatcher().dispatch({ envelope: envelopeOf('order.paid') })).toEqual([]);

    subscribers = [{ taskName: 'strict-sync', taskConstructor: StrictSync, timeoutSeconds: 30, eventTriggers: [{ id: 'strict', name: 'order.paid' }] }];
    const deliveries = await dispatcher().dispatch({ envelope: envelopeOf('order.paid') });

    expect(deliveries.map((delivery) => delivery.task)).toEqual(['strict-sync']);
  });

  it('answers a refused payload as that subscriber\'s outcome, dead-letters it to its file, and never fails the publisher', async () => {
    subscribers = [
      { taskName: 'strict-sync', taskConstructor: StrictSync, timeoutSeconds: 30, eventTriggers: [{ id: 'strict', name: 'order.paid' }] },
      { taskName: 'sync-crm', taskConstructor: SyncCrm, timeoutSeconds: 30, eventTriggers: [{ id: 'on-order', name: 'order.paid' }] },
    ];

    const deliveries = await dispatcher().dispatch({ envelope: envelopeOf('order.paid', 'submit-lead', { leadId: 7 }) });

    expect(deliveries).toHaveLength(2);
    expect(deliveries[0]).toMatchObject({
      task: 'strict-sync',
      triggerId: 'strict',
      outcome: { kind: 'rejected', reason: 'invalid-input', message: 'Invalid input: leadId (Invalid input: expected string, received number)' },
    });
    expect(deliveries[0].deadLetter).toBe(path.join(deadLetterRoot, 'strict-sync/strict.jsonl'));
    expect(deliveries[1]).toMatchObject({ task: 'sync-crm', outcome: { kind: 'rejected' } });
    const letters = fs.readFileSync(path.join(deadLetterRoot, 'strict-sync/strict.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    expect(letters).toHaveLength(1);
    expect(letters[0]).toMatchObject({ task: 'strict-sync', triggerId: 'strict', rejection: 'invalid-input' });
    expect(JSON.parse(letters[0].body).data).toEqual({ leadId: 7 });
    expect(fs.existsSync(ran)).toBe(false);
    expect(lines[1]).toBe('[event] order.paid -> strict-sync/strict rejected: Invalid input: leadId (Invalid input: expected string, received number) (saved to ' + deliveries[0].deadLetter + ')');
  });

  it('answers a handler that throws, and a task that cannot be built, as a failure of that delivery, and delivers to the next task', async () => {
    subscribers = [
      { taskName: 'throwing-sync', taskConstructor: ThrowingSync, timeoutSeconds: 30, eventTriggers: [{ id: 'boom', name: 'order.paid' }] },
      { taskName: 'unbuildable-sync', taskConstructor: UnbuildableSync, timeoutSeconds: 30, eventTriggers: [{ id: 'late', name: 'order.paid' }] },
      { taskName: 'sync-crm', taskConstructor: SyncCrm, timeoutSeconds: 30, eventTriggers: [{ id: 'on-order', name: 'order.paid' }] },
    ];

    const deliveries = await dispatcher().dispatch({ envelope: envelopeOf('order.paid') });

    expect(deliveries.map((delivery) => [delivery.task, delivery.outcome.kind, delivery.outcome.message])).toEqual([
      ['sync-crm', 'succeeded', undefined],
      ['throwing-sync', 'failed', 'crm unreachable'],
      ['unbuildable-sync', 'failed', 'a store is missing'],
    ]);
    expect(lines[2]).toBe('[event] order.paid -> throwing-sync/boom failed: crm unreachable');
    expect(fs.existsSync(path.join(deadLetterRoot, 'throwing-sync/boom.jsonl'))).toBe(false);
  });

  it('delivers a payload the schema accepts but a later subscriber\'s schema refuses, as its own refusal', async () => {
    const Narrow = WaldeEvent.define({ name: 'narrow.changed', payload: leadSchema });
    class Picky extends WaldeTask<{ leadId: string; min: number }, void, EventTriggerSource<{ leadId: string; min: number }>> {
      readonly inputSchema = { safeParse: (raw: unknown) => ((raw as { min?: unknown })?.min === 1 ? { success: true as const, data: raw } : { success: false as const, error: { issues: [{ path: ['min'], message: 'Required' }] } }) };
      readonly triggers = [WaldeTrigger.event('picky', Narrow)];
      async handler(): Promise<void> {
        record('picky', { ran: true });
      }
    }
    subscribers = [{ taskName: 'picky', taskConstructor: Picky, timeoutSeconds: 30, eventTriggers: [{ id: 'picky', name: 'narrow.changed' }] }];

    const deliveries = await dispatcher().dispatch({ envelope: envelopeOf('narrow.changed', 'cli', { leadId: 'l-1' }) });

    expect(deliveries[0].outcome).toMatchObject({ kind: 'rejected', message: 'Invalid input: min (Required)' });
  });

  it('ends a delivery at the timeout of the subscriber\'s runtime, as a failure of that delivery alone', async () => {
    class StuckSync extends WaldeTask<{ leadId: string }, void, EventTriggerSource<{ leadId: string }>> {
      readonly inputSchema = leadSchema;
      readonly triggers = [WaldeTrigger.event('stuck', OrderPaid)];
      async handler(): Promise<void> {
        await new Promise(() => undefined);
      }
    }
    subscribers = [
      { taskName: 'stuck-sync', taskConstructor: StuckSync, timeoutSeconds: 1, eventTriggers: [{ id: 'stuck', name: 'order.paid' }] },
      { taskName: 'sync-crm', taskConstructor: SyncCrm, timeoutSeconds: 30, eventTriggers: [{ id: 'on-order', name: 'order.paid' }] },
    ];

    const deliveries = await dispatcher().dispatch({ envelope: envelopeOf('order.paid') });

    expect(deliveries.map((delivery) => delivery.outcome.kind)).toEqual(['failed', 'succeeded']);
    expect(lines[1]).toBe('[event] order.paid -> stuck-sync/stuck failed: Task timed out after 1 second; the handler may still be running');
  });
});
