import { describe, it, expect, afterEach } from 'vitest';

import { EnvWaldeCloudConfigSource } from '@/sdk/infra/adapters/env-walde-cloud-config-source';

/**
 * The production configuration source: it reads the deploy-path-injected
 * environment and reports what is actually there — a missing or empty
 * value becomes `undefined`, and turning that into the
 * `WaldeConfigurationError` is `MakeWaldeCloud`'s policy (pinned in
 * `make-walde-cloud.spec.ts`), so this adapter never invents defaults.
 */
describe('EnvWaldeCloudConfigSource', () => {
  afterEach(() => {
    delete process.env.WALDE_NOTIFICATION_TOPIC_ARN;
    delete process.env.WALDE_TENANT_ID;
  });

  it('loads both notification variables from the environment', () => {
    process.env.WALDE_NOTIFICATION_TOPIC_ARN =
      'arn:aws:sns:eu-central-1:123456789012:site-1-events';
    process.env.WALDE_TENANT_ID = 't-real-tenant';

    const loaded = new EnvWaldeCloudConfigSource().load();

    expect(loaded).toEqual({
      topicArn: 'arn:aws:sns:eu-central-1:123456789012:site-1-events',
      tenantId: 't-real-tenant',
    });
  });

  it('treats an empty string as missing (an empty value is a misconfiguration, not a configuration)', () => {
    process.env.WALDE_NOTIFICATION_TOPIC_ARN = '';
    process.env.WALDE_TENANT_ID = '';

    const loaded = new EnvWaldeCloudConfigSource().load();

    expect(loaded).toEqual({ topicArn: undefined, tenantId: undefined });
  });

  it('reports absent variables as undefined, leaving the error to the factory', () => {
    const loaded = new EnvWaldeCloudConfigSource().load();

    expect(loaded).toEqual({ topicArn: undefined, tenantId: undefined });
  });
});
