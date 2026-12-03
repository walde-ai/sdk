import { SNSClient } from '@aws-sdk/client-sns';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';
import {
  IWaldeCloudConfigSource,
  WaldeCloudLoadedConfig,
} from '@/sdk/domain/ports/out/walde-cloud-config-source';
import { ConsoleEventPublisher } from '@/sdk/infra/adapters/console-event-publisher';
import { EnvWaldeCloudConfigSource } from '@/sdk/infra/adapters/env-walde-cloud-config-source';
import { SnsEventPublisher } from '@/sdk/infra/adapters/sns-event-publisher';
import { LOCAL_NOTIFICATION_TOPIC_ARN } from '@/sdk/infra/dev/local-notification-relay';
import { WaldeCloud } from '@/sdk/infra/futures/walde-cloud-future';
import type { WaldeCloudResolved } from '@/sdk/infra/futures/walde-cloud-future';

export interface WaldeCloudConfig {
  topicArn?: string;
  tenantId?: string;
  publisher?: IEventPublisher;
}

/**
 * The default source the no-argument `MakeWaldeCloud()` loads its
 * notification configuration from: the environment adapter, which reads
 * the deploy-path-injected `WALDE_NOTIFICATION_TOPIC_ARN` /
 * `WALDE_TENANT_ID` and reports a missing or empty value as `undefined`
 * (surfaced as a {@link WaldeConfigurationError} below).
 */
let defaultConfigSource: IWaldeCloudConfigSource = new EnvWaldeCloudConfigSource();

/**
 * Composition seam for the notification configuration source. The local
 * dev server (`WaldeDevServer`, booted by `walde dev`) calls this with
 * the local sentinel source ({@link LocalWaldeCloudConfigSource}) before
 * any user handler module loads, so a handler's no-argument
 * `MakeWaldeCloud()` resolves the local relay without any of the
 * environment-loading code running. Package-internal: the SDK's public
 * entry points do not expose it.
 */
export function setDefaultWaldeCloudConfigSource(source: IWaldeCloudConfigSource): void {
  defaultConfigSource = source;
}

/**
 * Build a backend-only {@link WaldeCloud} SDK entity.
 *
 * With no config, it loads `WALDE_NOTIFICATION_TOPIC_ARN` and
 * `WALDE_TENANT_ID` from the default configuration source (the
 * environment adapter — the deploy path injects both into every user
 * Cloud Lambda; an empty string is treated as missing →
 * {@link WaldeConfigurationError}). With config it accepts an optional
 * `topicArn`, `tenantId`, and a custom {@link IEventPublisher}, all of
 * which win over whatever the source carries.
 *
 * Local development: when the resolved topic ARN is the sentinel carried
 * by the locally injected source ({@link LOCAL_NOTIFICATION_TOPIC_ARN}),
 * the publish is routed to the log-based {@link ConsoleEventPublisher}
 * instead of SNS, so the documented no-argument form works unchanged
 * under `walde dev`.
 *
 * Both resolve to `Result<void, WaldeError>` at the terminal future. The
 * producer is the user-authored backend Cloud Lambda, which calls
 * `MakeWaldeCloud()` to publish directly to its site topic.
 */
export function MakeWaldeCloud(config?: WaldeCloudConfig): WaldeCloud {
  const publisherResolver = (): WaldeCloudResolved => {
    const loaded: WaldeCloudLoadedConfig = defaultConfigSource.load();
    const topicArn = config?.publisher ? '__injected-publisher__' : config?.topicArn ?? loaded.topicArn ?? '';
    const tenantId = config?.tenantId ?? loaded.tenantId ?? '';

    if (!topicArn || topicArn.trim() === '') {
      throw new WaldeConfigurationError(
        'WALDE_NOTIFICATION_TOPIC_ARN is not configured. MakeWaldeCloud requires a site notification topic ARN.',
        { hint: 'The deploy path injects WALDE_NOTIFICATION_TOPIC_ARN into every user Cloud Lambda.' },
      );
    }
    if (!tenantId || tenantId.trim() === '') {
      throw new WaldeConfigurationError(
        'WALDE_TENANT_ID is not configured. MakeWaldeCloud requires a tenant id.',
      );
    }

    const publisher: IEventPublisher = config?.publisher
      ? config.publisher
      : topicArn === LOCAL_NOTIFICATION_TOPIC_ARN
        ? new ConsoleEventPublisher()
        : new SnsEventPublisher(new SNSClient({}), topicArn);
    return { publisher, tenantId };
  };

  return new WaldeCloud(publisherResolver);
}
