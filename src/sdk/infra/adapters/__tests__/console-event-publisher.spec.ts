import { describe, it, expect, vi, afterEach } from 'vitest';

import { WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';
import type { ILocalEventDispatcher, LocalEventDispatchInput } from '@/sdk/domain/ports/out/local-event-dispatcher';
import { ConsoleEventPublisher } from '@/sdk/infra/adapters/console-event-publisher';
import { setLocalEventDispatcher } from '@/sdk/make-walde-cloud';

describe('ConsoleEventPublisher', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setLocalEventDispatcher(null);
  });

  it('logs the op, target, title, and body of the event to the console', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    const publisher = new ConsoleEventPublisher();
    await publisher.publish(
      WaldeCloudEvent.forAdminNotification({
        tenantId: 'local-dev-tenant',
        title: 'New contact form message from Jane',
        body: 'From: Jane <jane@example.com>\n\nHello world',
      })
    );

    expect(logSpy).toHaveBeenCalledOnce();
    const output = logSpy.mock.calls[0].join('\n');
    expect(output).toContain('notification.admin');
    expect(output).toContain('tenant:local-dev-tenant');
    expect(output).toContain('New contact form message from Jane');
    expect(output).toContain('From: Jane <jane@example.com>');
    expect(output).toContain('Hello world');
  });

  it('states that nothing is emailed, so the log line is self-explanatory', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    const publisher = new ConsoleEventPublisher();
    await publisher.publish(
      WaldeCloudEvent.forAdminNotification({
        tenantId: 't-tenant0001',
        title: 'Deploy complete',
        body: 'Your site is live',
      })
    );

    const output = logSpy.mock.calls[0].join('\n');
    expect(output).toContain('local relay');
    expect(output).toContain('nothing is emailed');
  });

  it('resolves without any network interaction (the publish never leaves the machine)', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    const publisher = new ConsoleEventPublisher();
    const result = await publisher.publish(
      WaldeCloudEvent.forAdminNotification({
        tenantId: 't-tenant0001',
        title: 't',
        body: 'b',
      })
    );

    expect(result).toBeUndefined();
    expect(logSpy).toHaveBeenCalledOnce();
  });

});

/**
 * The publisher routes by namespace (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 3): a notification is
 * logged as before, and an application event goes to the local dispatcher
 * the dev server installed, or is logged as published outside `walde dev`.
 */
describe('ConsoleEventPublisher: the application events', () => {
  const leadCreated = WaldeCloudEvent.forApplication({
    siteId: 'local-dev-site',
    name: 'lead.created',
    data: { leadId: 'l-1' },
    id: '94d1b0f2-1c1e-4a3a-9d0b-2f3f6c7c8e9a',
    time: '2026-12-16T09:14:02.511Z',
    source: 'cli',
  });

  class RecordingDispatcher implements ILocalEventDispatcher {
    readonly dispatched: LocalEventDispatchInput[] = [];

    async dispatch(input: LocalEventDispatchInput): Promise<[]> {
      this.dispatched.push(input);
      return [];
    }
  }

  afterEach(() => {
    setLocalEventDispatcher(null);
  });

  it('hands an application event to the installed local dispatcher, and logs nothing itself', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const dispatcher = new RecordingDispatcher();
    setLocalEventDispatcher(dispatcher);

    await new ConsoleEventPublisher().publish(leadCreated);

    expect(dispatcher.dispatched).toEqual([{ envelope: leadCreated.envelope }]);
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('logs that the event was published outside walde dev when no dispatcher is installed, and resolves', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await expect(new ConsoleEventPublisher().publish(leadCreated)).resolves.toBeUndefined();

    expect(logSpy).toHaveBeenCalledOnce();
    const output = logSpy.mock.calls[0].join('\n');
    expect(output).toContain('Event published outside walde dev: lead.created');
    expect(output).toContain('target: site:local-dev-site');
  });

  it('still logs a notification, whatever dispatcher is installed', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const dispatcher = new RecordingDispatcher();
    setLocalEventDispatcher(dispatcher);

    await new ConsoleEventPublisher().publish(WaldeCloudEvent.forAdminNotification({ tenantId: 't', title: 'New lead', body: 'A lead arrived' }));

    expect(dispatcher.dispatched).toEqual([]);
    const output = logSpy.mock.calls[0].join('\n');
    expect(output).toContain('notification.admin');
    expect(output).toContain('New lead');
  });
});
