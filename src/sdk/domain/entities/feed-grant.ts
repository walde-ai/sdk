import { WaldeGrant } from './grant/walde-grant';
import type { WaldeGrantKind } from './grant/grant-kinds';
import type { WaldeFeedClass } from './feed';
import { FeedDefinitionReader, isWaldeFeedClass } from './feed-definition-reader';

/** The grant kind string for feeds. */
export const FEED_GRANT_KIND_NAME = 'feed' as const;

/** The capability a feed grant offers: `publish`. Who may listen is the feed's own `auth`. */
export type WaldeFeedCapability = 'publish';

export const FEED_CAPABILITIES: readonly WaldeFeedCapability[] = Object.freeze(['publish']);

/** A frozen grant over a `WaldeFeed` subclass, built through `<Feed>.grant()` and extended with `.publish()`. */
export class WaldeFeedGrant<
  TFeedClass extends WaldeFeedClass,
  TCapability extends WaldeFeedCapability,
> extends WaldeGrant<typeof FEED_GRANT_KIND_NAME, TFeedClass, TCapability> {
  constructor(resource: TFeedClass, capabilities: readonly TCapability[]) {
    super(FEED_GRANT_KIND_NAME, resource, capabilities);
    Object.freeze(this);
  }

  publish(): WaldeFeedGrant<TFeedClass, 'publish'> {
    return new WaldeFeedGrant<TFeedClass, 'publish'>(this.resource, ['publish']);
  }
}

/** Registry entry for the `feed` grant kind. */
export const FEED_GRANT_KIND: WaldeGrantKind = Object.freeze({
  kind: FEED_GRANT_KIND_NAME,
  capabilities: FEED_CAPABILITIES,
  isResource: (value: unknown): boolean => isWaldeFeedClass(value),
  resourceName: (resource: unknown): string => new FeedDefinitionReader().fromClass(resource).name,
  noun: 'feed',
});
