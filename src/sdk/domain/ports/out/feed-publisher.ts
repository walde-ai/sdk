import type { Result } from '@/std';
import type { FeedParams } from '@/sdk/domain/entities/feed-address';
import type { FeedEnvelope } from '@/sdk/domain/entities/feed-envelope';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import type { WaldeFeedPublishError } from '@/sdk/domain/errors/walde-feed-publish-error';

/** One message on its way to the listeners of one stream. */
export interface FeedPublication {
  readonly feed: string;
  readonly params: FeedParams;
  readonly envelope: FeedEnvelope;
}

/**
 * Hands a message to what carries a site's feeds. `Ok` says that the
 * transport accepted it, never that a browser received it.
 */
export interface IFeedPublisher {
  publish(publication: FeedPublication): Promise<Result<void, WaldeFeedPublishError>>;
}

/** Builds the publisher of the running handler, which logs a failure through the handler's logger. */
export interface IFeedPublisherFactory {
  publisher(logger: ITaskLogger): IFeedPublisher;
}
