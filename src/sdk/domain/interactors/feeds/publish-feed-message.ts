import { err, ok } from '@/std';
import type { Result } from '@/std';
import type { WaldeFeedReceipt } from '@/sdk/domain/entities/feed';
import type { FeedDefinition } from '@/sdk/domain/entities/feed-definition';
import { FEED_ENVELOPE_VERSION } from '@/sdk/domain/entities/feed-envelope';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { WaldeFeedMessageError, WaldeFeedPublishError } from '@/sdk/domain/errors';
import type { IFeedPublisher } from '@/sdk/domain/ports/out/feed-publisher';
import { guardFeedAccess } from './guard-feed-access';

export interface PublishFeedMessageDependencies {
  readonly publisher: IFeedPublisher;
  readonly grants: WaldeGrantSet;
  readonly now: () => Date;
  readonly newId: () => string;
}

export interface PublishFeedMessageInput {
  readonly definition: FeedDefinition;
  readonly params: unknown;
  readonly message: unknown;
}

/**
 * `PublishFeedMessage` sends one message to one stream. It throws for a
 * feed the handler holds no grant for, and answers every other failure as a
 * value, so a message never undoes work the handler already did.
 */
export class PublishFeedMessage {
  constructor(private readonly dependencies: PublishFeedMessageDependencies) {}

  async execute(input: PublishFeedMessageInput): Promise<Result<WaldeFeedReceipt, WaldeFeedMessageError | WaldeFeedPublishError>> {
    const { definition } = input;
    const refused = guardFeedAccess(definition, 'publish', this.dependencies.grants);
    if (refused !== null) {
      throw refused;
    }
    const params = definition.readParams(input.params);
    if (params.isErr()) {
      return err(params.unwrapErr());
    }
    const message = definition.readMessage(input.message);
    if (message.isErr()) {
      return err(message.unwrapErr());
    }
    const receipt: WaldeFeedReceipt = {
      id: this.dependencies.newId(),
      publishedAt: this.dependencies.now().toISOString(),
    };
    const published = await this.dependencies.publisher.publish({
      feed: definition.name,
      params: params.unwrap(),
      envelope: { v: FEED_ENVELOPE_VERSION, ...receipt, message: message.unwrap().value },
    });
    return published.isErr() ? err(published.unwrapErr()) : ok(receipt);
  }
}
