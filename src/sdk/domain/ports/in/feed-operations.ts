import type { Future } from '@/std';
import type { WaldeFeedMessageInputOf, WaldeFeedReceipt } from '@/sdk/domain/entities/feed';
import type { WaldeFeedMessageError, WaldeFeedPublishError } from '@/sdk/domain/errors';
import type { Result } from '@/std';

/** The terminal step of a publication. */
export interface WaldeFeedPublishFuture extends Future<WaldeFeedReceipt, undefined> {
  resolve(): Promise<Result<WaldeFeedReceipt, WaldeFeedMessageError | WaldeFeedPublishError>>;
}

/** What a handler does with one stream of a feed it was granted. */
export interface WaldeFeedOperations<TFeed> {
  /**
   * Send one message to every browser that listens to this stream now. It
   * resolves to the message's identity, or to `Err` for a value the feed
   * refuses and for a transport that did not accept it.
   */
  publish(message: WaldeFeedMessageInputOf<TFeed>): WaldeFeedPublishFuture;
}
