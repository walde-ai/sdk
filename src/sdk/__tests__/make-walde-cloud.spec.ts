import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';

import {
  MakeWaldeCloud,
  setDefaultWaldeCloudConfigSource,
} from '@/sdk/make-walde-cloud';
import { NotificationTarget } from '@/sdk/domain/entities/notification-target';
import { EnvWaldeCloudConfigSource } from '@/sdk/infra/adapters/env-walde-cloud-config-source';
import {
  LOCAL_NOTIFICATION_TOPIC_ARN,
  LOCAL_TENANT_ID,
  LocalWaldeCloudConfigSource,
} from '@/sdk/infra/dev/local-notification-relay';

// The AWS SDK is mocked so the SNS-construction case is pinnable offline:
// resolving against a real topic ARN must construct the SNS publisher and
// publish to that ARN — without any network interaction.
vi.mock('@aws-sdk/client-sns', () => ({
  SNSClient: vi.fn(),
  PublishCommand: vi.fn(),
}));

/**
 * The notification configuration seam: the local relay is injected as a
 * dependency (the sentinel source, exactly the way `WaldeDevServer`
 * installs it), the default environment source keeps the
 * missing-configuration error for every process the dev server did not
 * configure, and explicit configuration always wins.
 */
describe('MakeWaldeCloud notification configuration', () => {
  beforeEach(() => {
    vi.mocked(SNSClient).mockImplementation(
      () => ({ send: async () => undefined }) as unknown as SNSClient,
    );
    vi.mocked(PublishCommand).mockImplementation(
      ((input: unknown) => ({ input })) as unknown as typeof PublishCommand,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setDefaultWaldeCloudConfigSource(new EnvWaldeCloudConfigSource());
    delete process.env.WALDE_NOTIFICATION_TOPIC_ARN;
    delete process.env.WALDE_TENANT_ID;
  });

  it('resolves the documented no-argument pattern offline with the locally injected sentinel source', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    setDefaultWaldeCloudConfigSource(new LocalWaldeCloudConfigSource());

    const result = await MakeWaldeCloud()
      .notification({ title: 'New contact form message from Jane', body: 'Hello world' })
      .to([NotificationTarget.Admin])
      .push()
      .resolve();

    expect(result.isOk()).toBe(true);
    expect(logSpy).toHaveBeenCalledOnce();
    const output = logSpy.mock.calls[0].join('\n');
    expect(output).toContain('notification.admin');
    expect(output).toContain(`tenant:${LOCAL_TENANT_ID}`);
    expect(output).toContain('New contact form message from Jane');
    expect(output).toContain('Hello world');
    // The SNS publisher is never constructed under the local relay.
    expect(SNSClient).not.toHaveBeenCalled();
  });

  it('also routes the raw event primitive to the console under the locally injected source', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    setDefaultWaldeCloudConfigSource(new LocalWaldeCloudConfigSource());

    const result = await MakeWaldeCloud()
      .event({
        version: '2026-06-22',
        op: 'notification.admin',
        target: `tenant:${LOCAL_TENANT_ID}`,
        data: { title: 'Hello', body: 'World' },
      })
      .emit()
      .resolve();

    expect(result.isOk()).toBe(true);
    const output = logSpy.mock.calls[0].join('\n');
    expect(output).toContain('notification.admin');
    expect(output).toContain('Hello');
    expect(output).toContain('World');
  });

  it('keeps an explicitly injected publisher in charge even under the locally injected source', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    setDefaultWaldeCloudConfigSource(new LocalWaldeCloudConfigSource());
    const published: string[] = [];
    const publisher = {
      publish: async (event: { toJSON(): string }): Promise<void> => {
        published.push(event.toJSON());
      },
    };

    const result = await MakeWaldeCloud({ publisher })
      .notification({ title: 'Recorded', body: 'By the injected publisher' })
      .to([NotificationTarget.Admin])
      .push()
      .resolve();

    expect(result.isOk()).toBe(true);
    expect(published).toHaveLength(1);
    expect(JSON.parse(published[0]).data).toEqual({
      title: 'Recorded',
      body: 'By the injected publisher',
    });
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('still surfaces a WaldeConfigurationError when the default environment source carries no topic', async () => {
    const result = await MakeWaldeCloud()
      .notification({ title: 'x', body: 'y' })
      .to([NotificationTarget.Admin])
      .push()
      .resolve();

    expect(result.isErr()).toBe(true);
    expect((result.unwrapErr() as Error).message).toMatch(/WALDE_NOTIFICATION_TOPIC_ARN/);
  });

  it('surfaces a WaldeConfigurationError for a missing tenant id when only the topic is configured', async () => {
    process.env.WALDE_NOTIFICATION_TOPIC_ARN =
      'arn:aws:sns:eu-central-1:123456789012:site-1-events';

    const result = await MakeWaldeCloud()
      .notification({ title: 'x', body: 'y' })
      .to([NotificationTarget.Admin])
      .push()
      .resolve();

    expect(result.isErr()).toBe(true);
    expect((result.unwrapErr() as Error).message).toMatch(/WALDE_TENANT_ID/);
  });

  it('constructs the SNS publisher for a non-sentinel topic ARN', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const realArn = 'arn:aws:sns:eu-central-1:123456789012:site-1-events';

    const result = await MakeWaldeCloud({ topicArn: realArn, tenantId: 't-real-tenant' })
      .notification({ title: 'Real publish', body: 'To the site topic' })
      .to([NotificationTarget.Admin])
      .push()
      .resolve();

    expect(result.isOk()).toBe(true);
    expect(SNSClient).toHaveBeenCalledWith({});
    expect(PublishCommand).toHaveBeenCalledWith(
      expect.objectContaining({ TopicArn: realArn }),
    );
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('routes an explicitly configured sentinel ARN to the console publisher', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    const result = await MakeWaldeCloud({
      topicArn: LOCAL_NOTIFICATION_TOPIC_ARN,
      tenantId: LOCAL_TENANT_ID,
    })
      .notification({ title: 'On purpose', body: 'Targeting the local relay explicitly' })
      .to([NotificationTarget.Admin])
      .push()
      .resolve();

    expect(result.isOk()).toBe(true);
    expect(SNSClient).not.toHaveBeenCalled();
    const output = logSpy.mock.calls[0].join('\n');
    expect(output).toContain('On purpose');
    expect(output).toContain('Targeting the local relay explicitly');
  });
});
