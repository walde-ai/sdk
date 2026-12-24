import { Future } from '@/std';
import type { Result } from '@/std';
import type { WaldeFeedReceipt } from '@/sdk/domain/entities/feed';
import type { FeedDefinition } from '@/sdk/domain/entities/feed-definition';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import type { WaldeFeedMessageError, WaldeFeedPublishError } from '@/sdk/domain/errors';
import { PublishFeedMessage } from '@/sdk/domain/interactors/feeds/publish-feed-message';
import type { IFeedPublisherFactory } from '@/sdk/domain/ports/out/feed-publisher';

/**
 * What a publication needs. The factory and the logger are read when the
 * future resolves, so a publisher `walde dev` installs later is honoured.
 */
export interface CloudFeedFutureDependencies {
  readonly publisherFactory: () => IFeedPublisherFactory;
  readonly logger: () => ITaskLogger;
  readonly grants: WaldeGrantSet;
  readonly now: () => Date;
  readonly newId: () => string;
}

interface CloudFeedStream {
  readonly definition: FeedDefinition;
  readonly params: unknown;
}

/** `this.cloud().feed(Class, params)`: one stream of one feed. It only navigates. */
export class CloudFeedFuture {
  constructor(private readonly dependencies: CloudFeedFutureDependencies, private readonly stream: CloudFeedStream) {}

  publish(message: unknown): CloudFeedPublishFuture {
    return new CloudFeedPublishFuture(this.dependencies, this.stream, message);
  }
}

/** The terminal future of `publish(message)`. */
export class CloudFeedPublishFuture extends Future<WaldeFeedReceipt, undefined> {
  constructor(
    private readonly dependencies: CloudFeedFutureDependencies,
    private readonly stream: CloudFeedStream,
    private readonly message: unknown,
  ) {
    super({ parent: undefined });
  }

  async resolve(): Promise<Result<WaldeFeedReceipt, WaldeFeedMessageError | WaldeFeedPublishError>> {
    const { publisherFactory, logger, grants, now, newId } = this.dependencies;
    const interactor = new PublishFeedMessage({ publisher: publisherFactory().publisher(logger()), grants, now, newId });
    return await interactor.execute({ ...this.stream, message: this.message });
  }
}
