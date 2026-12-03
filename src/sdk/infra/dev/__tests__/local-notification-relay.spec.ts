import { describe, it, expect, afterEach } from 'vitest';

import {
  LOCAL_NOTIFICATION_TOPIC_ARN,
  LOCAL_TENANT_ID,
  LocalWaldeCloudConfigSource,
} from '@/sdk/infra/dev/local-notification-relay';

/**
 * The local relay's configuration source: it carries the sentinel pair and
 * nothing else. It is injected through the factory's composition seam
 * (`setDefaultWaldeCloudConfigSource`) by `WaldeDevServer.start()`, so it
 * must never touch the process environment — neither reading real values
 * (that is the environment source's job, deliberately unexercised in
 * local dev) nor writing the sentinels into it.
 */
describe('LocalWaldeCloudConfigSource', () => {
  afterEach(() => {
    delete process.env.WALDE_NOTIFICATION_TOPIC_ARN;
    delete process.env.WALDE_TENANT_ID;
  });

  it('loads the sentinel relay configuration (the local stand-in for the deploy-path pair)', () => {
    const loaded = new LocalWaldeCloudConfigSource().load();

    expect(loaded).toEqual({
      topicArn: LOCAL_NOTIFICATION_TOPIC_ARN,
      tenantId: LOCAL_TENANT_ID,
    });
  });

  it('never writes the environment: no sentinel value lands in process.env', () => {
    new LocalWaldeCloudConfigSource().load();

    expect(process.env.WALDE_NOTIFICATION_TOPIC_ARN).toBeUndefined();
    expect(process.env.WALDE_TENANT_ID).toBeUndefined();
  });

  it('never reads the environment: exported values do not change the local relay configuration', () => {
    process.env.WALDE_NOTIFICATION_TOPIC_ARN =
      'arn:aws:sns:eu-central-1:123456789012:site-1-events';
    process.env.WALDE_TENANT_ID = 't-real-tenant';

    const loaded = new LocalWaldeCloudConfigSource().load();

    expect(loaded.topicArn).toBe(LOCAL_NOTIFICATION_TOPIC_ARN);
    expect(loaded.tenantId).toBe(LOCAL_TENANT_ID);
  });
});
