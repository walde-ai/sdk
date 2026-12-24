import { PUBLIC_CLOUD_API_AUTH_RULE, readAuthRule, type ReadApiAuthPoolEntry } from '@/sdk/domain/entities/cloud-api-auth-rule';
import { FeedDefinitionReader, feedFilePath } from '@/sdk/domain/entities/feed-definition-reader';
import { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { CloudFeedDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

/**
 * Validate a feed module and return its definition as plain data: the
 * feed's name, its rule read against the project's pools, whether it has
 * parameters, how it declares `authorize`, and the grants `authorize` uses.
 * The push's generated descriptor entry calls this for every file of the
 * feeds directory inside the child process, and `walde dev` at start.
 *
 * `authPools` is `null` when a pool of the project could not be read: the
 * push already fails for that, so the rule is not read against a list that
 * is not whole.
 */
export function readFeedsModule(moduleNamespace: object, filePath: string, authPools: readonly ReadApiAuthPoolEntry[] | null): CloudFeedDescriptor {
  const definition = new FeedDefinitionReader().fromModule(moduleNamespace, filePath);
  const file = feedFilePath(definition.name);
  const auth = authPools === null
    ? PUBLIC_CLOUD_API_AUTH_RULE
    : readAuthRule({ owner: definition.feed, pools: authPools, source: { label: `${file}: feed "${definition.name}"`, filePath: file } });
  return Object.freeze({
    name: definition.name,
    auth,
    parameters: definition.parameters,
    check: definition.check,
    permissions: WaldeGrantSet.fromPermissions(definition.feed.permissions, definition.feedClass.name).entries(),
  });
}
