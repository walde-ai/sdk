import { describe, it, expect, vi, afterEach } from 'vitest';

import { WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';
import { ConsoleEventPublisher } from '@/sdk/infra/adapters/console-event-publisher';

describe('ConsoleEventPublisher', () => {
  afterEach(() => {
    vi.restoreAllMocks();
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
