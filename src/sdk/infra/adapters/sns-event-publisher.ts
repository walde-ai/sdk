import {
  SNSClient,
  PublishCommand,
} from '@aws-sdk/client-sns';
import { WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';
import { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';

/**
 * Publishes one event to a site's `{siteId}-events` SNS topic.
 *
 * The `Message` is the serialized envelope JSON; the `op` message attribute
 * mirrors the envelope `op` for observability and future subscription
 * filtering. A thrown AWS error propagates to the caller as a transient
 * failure.
 */
export class SnsEventPublisher implements IEventPublisher {
  constructor(
    private readonly snsClient: SNSClient,
    private readonly topicArn: string,
  ) {}

  async publish(event: WaldeCloudEvent): Promise<void> {
    await this.snsClient.send(
      new PublishCommand({
        TopicArn: this.topicArn,
        Message: event.toJSON(),
        MessageAttributes: {
          op: { DataType: 'String', StringValue: event.op },
        },
      }),
    );
  }
}
