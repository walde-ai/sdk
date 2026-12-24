import type { FeedCheck } from './feed-definition';

/**
 * One feed of a site as the admin clients list it, from the site's registry
 * as the last push applied it.
 */
export interface SiteFeed {
  readonly name: string;
  /** Who may listen: anyone, anyone with the user known when there is one, or a signed-in user. */
  readonly mode: 'public' | 'optional' | 'required';
  /** The user pools the rule accepts, by name; empty for a public feed. */
  readonly pools: readonly string[];
  /** Whether the feed has parameters. */
  readonly parameters: boolean;
  /** How the feed declares `authorize`: not at all, as `WaldeFeed.ANY_PARAMS`, or as a method. */
  readonly authorize: FeedCheck;
}
