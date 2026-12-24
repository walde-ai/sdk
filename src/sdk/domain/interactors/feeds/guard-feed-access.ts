import type { FeedDefinition } from '@/sdk/domain/entities/feed-definition';
import type { WaldeFeedCapability } from '@/sdk/domain/entities/feed-grant';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { WaldeFeedAccessError } from '@/sdk/domain/errors';

/**
 * The runtime access guard of feeds: the handler must grant the capability
 * on that exact feed class. It answers the `WaldeFeedAccessError` to raise,
 * or `null`.
 */
export function guardFeedAccess(definition: FeedDefinition, capability: WaldeFeedCapability, grants: WaldeGrantSet): WaldeFeedAccessError | null {
  if (grants.covers(definition.feedClass, capability)) {
    return null;
  }
  return new WaldeFeedAccessError(
    `The Cloud API handler ${grants.handlerName} does not grant ${capability} on the feed "${definition.name}". Add ${definition.feedClass.name}.grant().${capability}() to its readonly permissions.`,
    {
      handler: grants.handlerName,
      feed: definition.name,
      feedClass: definition.feedClass.name,
      capability,
      grantedCapabilities: [...grants.capabilitiesOf(definition.feedClass)],
    },
  );
}
