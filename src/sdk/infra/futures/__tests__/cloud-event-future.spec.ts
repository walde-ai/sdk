import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError, WaldeValidationError } from '@/sdk/domain/errors';
import type { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';
import { NotificationTarget } from '@/sdk/domain/entities/notification-target';
import type { TaskExecution } from '@/sdk/domain/entities/task-context';
import { WaldeWhatsApp } from '@/sdk/domain/entities/channel-connectors';
import { WaldeEvent } from '@/sdk/domain/entities/walde-event';
import type { WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';
import { WaldeCloudRelay } from '../walde-cloud-future';
import { EventEmitFuture } from '../cloud-event-future';

const leadSchema = {
  safeParse: (raw: unknown) => {
    const leadId = (raw as { leadId?: unknown } | null)?.leadId;
    return typeof leadId === 'string' && leadId.length > 0
      ? { success: true as const, data: { leadId } }
      : { success: false as const, error: { issues: [{ path: ['leadId'], message: 'Invalid input: expected string, received number' }] } };
  },
};

/**
 * `cloud.events().emit(definition, payload).resolve()` (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 3): the publish chain of
 * an application event. The payload is validated when the future is created;
 * the envelope carries the site, the publisher and a fresh id; the answer
 * says whether the topic accepted the event.
 */
describe('WaldeCloudRelay.events().emit', () => {
  const LeadCreated = WaldeEvent.define({ name: 'lead.created', payload: leadSchema });

  function relayOver(publisher: IEventPublisher, resolved: Partial<{ siteId: string | undefined; source: string; tenantId: string }> = {}): WaldeCloudRelay {
    return new WaldeCloudRelay(
      () => ({ publisher, tenantId: 't-1', siteId: 'k3v9q2m7xw1p0zr8t4yb', source: 'submit-lead', ...resolved }),
      () => { throw new Error('no configuration source in this test'); },
    );
  }

  class RecordingPublisher implements IEventPublisher {
    readonly published: WaldeCloudEvent[] = [];

    async publish(event: WaldeCloudEvent): Promise<void> {
      this.published.push(event);
    }
  }

  it('validates the payload when the future is created: a refusal throws WaldeValidationError naming the event and its issues', () => {
    const publisher = new RecordingPublisher();
    const relay = relayOver(publisher);

    expect(() => relay.events().emit(LeadCreated, { leadId: 7 } as unknown as { leadId: string })).toThrowError(WaldeValidationError);
    expect(() => relay.events().emit(LeadCreated, { leadId: 7 } as unknown as { leadId: string })).toThrowError(
      'The payload of the event "lead.created" fails its schema: Invalid input: leadId (Invalid input: expected string, received number)',
    );
    expect(() => relay.events().emit(LeadCreated, undefined as unknown as { leadId: string })).toThrowError(
      'The payload of the event "lead.created" is not a plain object; an event payload is a JSON object.',
    );
    expect(publisher.published).toEqual([]);
  });

  it('refuses an event of the platform before it reads the payload, because no project defines one', () => {
    const publisher = new RecordingPublisher();

    for (const event of [WaldeWhatsApp.Message, WaldeWhatsApp.Status]) {
      expect(() => relayOver(publisher).events().emit(event as never, {} as never)).toThrowError(
        `The event "${event.name}" belongs to the platform; the SDK refuses to publish it, and a task can only subscribe to it.`,
      );
    }
    expect(publisher.published).toEqual([]);
  });

  it('refuses the raw call for an event of the platform, and publishes any other op as before', async () => {
    const publisher = new RecordingPublisher();
    const emit = (op: string) => relayOver(publisher).event({ version: '1', op, target: 'site:k3v9q2m7xw1p0zr8t4yb', data: {} }).emit().resolve();

    for (const { name } of [WaldeWhatsApp.Message, WaldeWhatsApp.Status]) {
      const refused = await emit(name);
      expect(refused.isErr() && refused.error).toBeInstanceOf(WaldeValidationError);
      expect(refused).toMatchObject({ error: { message: `The event "${name}" belongs to the platform; the SDK refuses to publish it, and a task can only subscribe to it.` } });
    }
    expect(publisher.published).toEqual([]);

    expect((await emit('lead.created')).isOk()).toBe(true);
    expect(publisher.published.map(({ op }) => op)).toEqual(['lead.created']);
  });

  it('publishes the envelope of the contract: the name as op, the site as target, a fresh UUID, the instant, the publisher and the parsed payload', async () => {
    const publisher = new RecordingPublisher();
    const before = new Date();

    const result = await relayOver(publisher).events().emit(LeadCreated, { leadId: 'l-1' }).resolve();

    expect(result.isOk()).toBe(true);
    expect(publisher.published).toHaveLength(1);
    const envelope = JSON.parse(publisher.published[0].toJSON()) as Record<string, unknown>;
    expect(envelope).toEqual({
      version: '2026-06-22',
      op: 'lead.created',
      target: 'site:k3v9q2m7xw1p0zr8t4yb',
      id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
      time: expect.any(String),
      source: 'submit-lead',
      data: { leadId: 'l-1' },
    });
    expect(Date.parse(envelope.time as string)).toBeGreaterThanOrEqual(before.getTime() - 1);
    expect(publisher.published[0].op).toBe('lead.created');
  });

  it('mints a new id per publication', async () => {
    const publisher = new RecordingPublisher();
    const events = relayOver(publisher).events();

    await events.emit(LeadCreated, { leadId: 'a' }).resolve();
    await events.emit(LeadCreated, { leadId: 'b' }).resolve();

    const ids = publisher.published.map((event) => event.envelope.id);
    expect(new Set(ids).size).toBe(2);
  });

  it('answers WaldeConfigurationError when the configuration carries no site, without publishing', async () => {
    const publisher = new RecordingPublisher();

    const result = await relayOver(publisher, { siteId: undefined }).events().emit(LeadCreated, { leadId: 'l-1' }).resolve();

    expect(result.isErr()).toBe(true);
    expect(result.unwrapErr()).toBeInstanceOf(WaldeConfigurationError);
    expect(result.unwrapErr().message).toBe('WALDE_SITE_ID is not configured. MakeWaldeCloud requires a site id to publish an application event.');
    expect(publisher.published).toEqual([]);
  });

  it('answers the publisher\'s error when the publish fails, as a notification does', async () => {
    const failing: IEventPublisher = {
      publish: async (): Promise<void> => {
        throw new Error('SNS is down');
      },
    };

    const result = await relayOver(failing).events().emit(LeadCreated, { leadId: 'l-1' }).resolve();

    expect(result.isErr()).toBe(true);
    expect(result.unwrapErr().message).toBe('SNS is down');
  });

  it('leaves the notification chain and the raw event chain unchanged', async () => {
    const publisher = new RecordingPublisher();
    const relay = relayOver(publisher);

    await relay.notification({ title: 'Hi', body: 'there' }).to([NotificationTarget.Admin]).push().resolve();
    await relay.event({ version: '2026-06-22', op: 'notification.admin', target: 'tenant:t-1', data: { title: 'Hi', body: 'there' } }).emit().resolve();

    expect(publisher.published.map((event) => event.op)).toEqual(['notification.admin', 'notification.admin']);
    expect(publisher.published.every((event) => event.envelope.id === undefined)).toBe(true);
    expect((await relay.resolve()).isErr()).toBe(true);
  });

  it('names the execution\'s task as the publisher, as the composition resolves it from the bound context', () => {
    const execution: TaskExecution = { id: 'e-1', taskName: 'submit-lead', taskKind: 'task' };
    const resolved = relayOver(new RecordingPublisher(), { source: execution.taskName }).resolveDependencies();

    expect(resolved.source).toBe('submit-lead');
    expect(resolved.siteId).toBe('k3v9q2m7xw1p0zr8t4yb');
  });

  it('is the terminal future, resolving to Result<void, Error>', async () => {
    const future = relayOver(new RecordingPublisher()).events().emit(LeadCreated, { leadId: 'l-1' });

    expect(future).toBeInstanceOf(EventEmitFuture);
    const result = await future.resolve();
    expect(result.isOk() ? result.unwrap() : result.unwrapErr()).toBeUndefined();
  });
});
