import { SNSClient } from '@aws-sdk/client-sns';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';
import { SnsEventPublisher } from '@/sdk/infra/adapters/sns-event-publisher';
import { WaldeCloud } from '@/sdk/infra/futures/walde-cloud-future';
import type { WaldeCloudResolved } from '@/sdk/infra/futures/walde-cloud-future';

export interface WaldeCloudConfig {
  topicArn?: string;
  tenantId?: string;
  publisher?: IEventPublisher;
}

/**
 * Build a backend-only {@link WaldeCloud} SDK entity.
 *
 * With no config, it reads `WALDE_NOTIFICATION_TOPIC_ARN` and
 * `WALDE_TENANT_ID` from `process.env` (an empty string is treated as
 * missing → {@link WaldeConfigurationError}). With config it accepts an
 * optional `topicArn`, `tenantId`, and a custom {@link IEventPublisher}.
 *
 * Both resolve to `Result<void, WaldeError>` at the terminal future. The
 * producer is the user-authored backend Cloud Lambda, which calls
 * `MakeWaldeCloud()` to publish directly to its site topic.
 */
export function MakeWaldeCloud(config?: WaldeCloudConfig): WaldeCloud {
  const publisherResolver = (): WaldeCloudResolved => {
    const topicArn = config?.publisher ? '__injected-publisher__' : config?.topicArn ?? process.env.WALDE_NOTIFICATION_TOPIC_ARN ?? '';
    const tenantId = config?.tenantId ?? process.env.WALDE_TENANT_ID ?? '';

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

    const publisher: IEventPublisher = config?.publisher ?? new SnsEventPublisher(new SNSClient({}), topicArn);
    return { publisher, tenantId };
  };

  return new WaldeCloud(publisherResolver);
}
