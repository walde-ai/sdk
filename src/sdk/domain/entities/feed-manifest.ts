import type { CloudApiAuthRule } from './cloud-api-auth-rule';

/** Where a site publishes the feeds a page may listen to. */
export const FEEDS_MANIFEST_PATH = '/_walde/manifests/feeds.json';
/** The version of that document. */
export const FEEDS_MANIFEST_API_VERSION = '2026-12-22';

export type PublicFeedMode = 'public' | 'optional' | 'required';

/** One feed as the public manifest names it. `pools` are the user pools its rule accepts. */
export interface PublicFeed {
  readonly name: string;
  readonly mode: PublicFeedMode;
  readonly pools: readonly string[];
}

/**
 * The public manifest of a site's feeds: the host the connection protocol
 * asks for, the address a page connects to, and the feeds sorted by name.
 * It names no group, no user and no parameter. Both addresses are the empty
 * string when the site has no feed.
 */
export interface PublicFeedsManifest {
  readonly apiVersion: typeof FEEDS_MANIFEST_API_VERSION;
  readonly httpHost: string;
  readonly realtimeUrl: string;
  readonly feeds: readonly PublicFeed[];
}

const MODES: readonly PublicFeedMode[] = ['public', 'optional', 'required'];

function isMode(value: unknown): value is PublicFeedMode {
  return (MODES as readonly unknown[]).includes(value);
}

/** One feed's entry of the public manifest, from its name and its rule. */
export function publicFeedOf(name: string, rule: CloudApiAuthRule): PublicFeed {
  return { name, mode: rule.mode, pools: [...new Set(rule.branches.map((branch): string => branch.pool))].sort() };
}

function parseFeed(value: unknown): PublicFeed | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { name, mode, pools } = value as Record<string, unknown>;
  if (typeof name !== 'string' || !isMode(mode) || !Array.isArray(pools) || !pools.every((pool): pool is string => typeof pool === 'string')) {
    return null;
  }
  return { name, mode, pools };
}

/** Read the public manifest, or `null` for a document of another version or shape. */
export function parsePublicFeedsManifest(document: unknown): PublicFeedsManifest | null {
  if (typeof document !== 'object' || document === null) {
    return null;
  }
  const { apiVersion, httpHost, realtimeUrl, feeds } = document as Record<string, unknown>;
  if (apiVersion !== FEEDS_MANIFEST_API_VERSION || typeof httpHost !== 'string' || typeof realtimeUrl !== 'string' || !Array.isArray(feeds)) {
    return null;
  }
  const parsed = feeds.map(parseFeed);
  return parsed.every((feed): feed is PublicFeed => feed !== null) ? { apiVersion, httpHost, realtimeUrl, feeds: parsed } : null;
}
